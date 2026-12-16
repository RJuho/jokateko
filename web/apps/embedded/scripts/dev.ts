import { readFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import * as esbuild from 'esbuild'
import { solidPlugin } from '../../../scripts/solid-plugin.ts'

const port = Number(process.env.PORT) || 4321
const host = process.env.HOST || '127.0.0.1'
const backendUrlRaw = process.env.BACKEND_URL || 'http://127.0.0.1:8080'

function isAllowedHostHeader(
	hostHeader: string | undefined,
	configuredHost: string,
): boolean {
	if (!hostHeader) return false
	let parsed: URL
	try {
		parsed = new URL(`http://${hostHeader}`)
	} catch {
		return false
	}
	if (
		parsed.username
		|| parsed.password
		|| parsed.pathname !== '/'
		|| parsed.search !== ''
		|| parsed.hash !== ''
	) {
		return false
	}
	const hostname = parsed.hostname.toLowerCase()
	if (
		hostname === 'localhost'
		|| hostname.endsWith('.localhost')
		|| hostname === '127.0.0.1'
		|| hostname === '[::1]'
	) {
		return true
	}
	const normalizedConfigured = configuredHost.trim().toLowerCase()
	if (
		normalizedConfigured !== ''
		&& normalizedConfigured !== '0.0.0.0'
		&& normalizedConfigured !== '::'
		&& normalizedConfigured !== '[::]'
	) {
		const expected =
			normalizedConfigured.includes(':')
			&& !normalizedConfigured.startsWith('[')
				? `[${normalizedConfigured}]`
				: normalizedConfigured
		if (hostname === expected) {
			return true
		}
	}
	return false
}

let backendUrl: URL
try {
	backendUrl = new URL(backendUrlRaw)
} catch {
	console.error(`❌ Invalid BACKEND_URL: "${backendUrlRaw}"`)
	process.exit(1)
}
if (backendUrl.protocol !== 'http:' && backendUrl.protocol !== 'https:') {
	console.error(
		`❌ Unsupported BACKEND_URL protocol "${backendUrl.protocol}". Expected http: or https:.`,
	)
	process.exit(1)
}

const appDir = resolve(import.meta.dirname, '..')
const webDir = resolve(appDir, '../..')
const require = createRequire(import.meta.url)
const templatePath = resolve(appDir, 'index.html')
const cssEntryPath = require.resolve('@jokateko/ui/styles.css')
const mermaidPath = require.resolve('mermaid/dist/mermaid.min.js')

const cssContext = await esbuild.context({
	entryPoints: [cssEntryPath],
	bundle: true,
	write: false,
})

const jsContext = await esbuild.context({
	entryPoints: [resolve(appDir, 'src/main.tsx')],
	bundle: true,
	format: 'esm',
	platform: 'browser',
	conditions: ['solid', 'browser', 'development'],
	plugins: [solidPlugin({ dev: true, root: webDir })],
	sourcemap: 'inline',
	define: {
		'process.env.NODE_ENV': JSON.stringify('development'),
	},
	write: false,
})

async function buildDevCSS(): Promise<string> {
	const result = await cssContext.rebuild()
	if (result.outputFiles.length === 0) {
		throw new Error('esbuild produced no CSS output files')
	}
	return result.outputFiles[0].text
}

async function buildDevJS(): Promise<string> {
	const result = await jsContext.rebuild()
	if (result.outputFiles.length === 0) {
		throw new Error('esbuild produced no output files')
	}
	return result.outputFiles[0].text
}

function proxyApi(
	req: http.IncomingMessage,
	res: http.ServerResponse,
	reqUrl: URL,
) {
	const target = new URL(backendUrl.href)
	target.pathname = reqUrl.pathname
	target.search = reqUrl.search
	const client = target.protocol === 'https:' ? https : http

	const headers: http.OutgoingHttpHeaders = {
		...req.headers,
		host: target.host,
	}

	const proxyReq = client.request(
		target,
		{
			method: req.method,
			headers,
		},
		(proxyRes) => {
			proxyRes.on('error', () => {
				if (!res.destroyed) {
					res.destroy()
				}
			})
			res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
			proxyRes.pipe(res)
		},
	)

	const destroyUpstream = () => {
		if (!proxyReq.destroyed) {
			proxyReq.destroy()
		}
	}

	req.on('error', destroyUpstream)
	res.on('close', destroyUpstream)
	res.on('error', destroyUpstream)

	proxyReq.on('error', () => {
		if (!res.headersSent) {
			res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
			res.end(
				JSON.stringify({
					error:
						'Go backend is offline. Run "jokateko serve" or export BACKEND_URL.',
				}),
			)
		} else if (!res.destroyed) {
			res.destroy()
		}
	})

	req.pipe(proxyReq)
}

const server = http.createServer(async (req, res) => {
	if (!isAllowedHostHeader(req.headers.host, host)) {
		res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
		res.end('Forbidden')
		return
	}

	let reqUrl: URL
	try {
		reqUrl = new URL(
			req.url ?? '/',
			`http://${req.headers.host ?? 'localhost'}`,
		)
	} catch {
		res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
		res.end('Bad Request')
		return
	}

	try {
		// Reverse proxy /api/* requests to Go backend if running (including SSE streams)
		if (reqUrl.pathname === '/api' || reqUrl.pathname.startsWith('/api/')) {
			proxyApi(req, res, reqUrl)
			return
		}

		// Lazily loaded Mermaid runtime (the dev build has no version/SRI defines)
		if (reqUrl.pathname === '/assets/mermaid-dev.min.js') {
			const mermaidJs = await readFile(mermaidPath, 'utf-8')
			res.writeHead(200, {
				'Content-Type': 'text/javascript; charset=utf-8',
				'Cache-Control': 'no-store',
			})
			res.end(mermaidJs)
			return
		}

		// On-demand native CSS bundling
		if (reqUrl.pathname === '/src/styles.css') {
			const css = await buildDevCSS()
			res.writeHead(200, {
				'Content-Type': 'text/css; charset=utf-8',
				'Cache-Control': 'no-store',
			})
			res.end(css)
			return
		}

		// On-demand incremental esbuild rebuild
		if (reqUrl.pathname === '/src/main.tsx') {
			const js = await buildDevJS()
			res.writeHead(200, {
				'Content-Type': 'text/javascript; charset=utf-8',
				'Cache-Control': 'no-store',
			})
			res.end(js)
			return
		}

		// Fallback for client-side routing
		const html = (await readFile(templatePath, 'utf-8'))
			.replace('href="./src/styles.css"', 'href="/src/styles.css"')
			.replace('src="./src/main.tsx"', 'src="/src/main.tsx"')
		res.writeHead(200, {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'no-store',
		})
		res.end(html)
	} catch (err) {
		console.error('❌ Dev server error:', err)
		if (!res.headersSent) {
			res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
		}
		if (!res.writableEnded) {
			res.end(err instanceof Error ? err.message : String(err))
		}
	}
})

server.listen(port, host, () => {
	console.log('🚀 Jokateko UI Dev Server running (Node + esbuild):')
	console.log(`   ➜ Local:        http://localhost:${port}/`)
	console.log(`   ➜ Network:      http://${host}:${port}/`)
	if (host === '0.0.0.0') {
		console.log(`   ➜ Devcontainer: http://127.0.0.1:${port}/`)
	}
})

async function shutdown() {
	server.close()
	await Promise.all([cssContext.dispose(), jsContext.dispose()])
	process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
