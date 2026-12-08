import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import * as esbuild from 'esbuild'

const execFileAsync = promisify(execFile)
const MAX_BUFFER = 16 * 1024 * 1024

const port = Number(process.env.PORT) || 4321
const host = process.env.HOST || '0.0.0.0'
const backendUrlRaw = process.env.BACKEND_URL || 'http://127.0.0.1:8080'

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

const webDir = resolve(import.meta.dirname, '..')
const tailwindBin = resolve(webDir, 'node_modules/.bin/tailwindcss')
const templatePath = resolve(webDir, 'index.html')
const mermaidPath = resolve(webDir, 'node_modules/mermaid/dist/mermaid.min.js')

const jsContext = await esbuild.context({
	entryPoints: [resolve(webDir, 'src/main.tsx')],
	bundle: true,
	format: 'esm',
	platform: 'browser',
	jsx: 'automatic',
	jsxImportSource: 'preact',
	sourcemap: 'inline',
	define: {
		'process.env.NODE_ENV': JSON.stringify('development'),
	},
	write: false,
})

async function buildDevCSS(): Promise<string> {
	const { stdout } = await execFileAsync(
		tailwindBin,
		['-i', 'src/styles.css'],
		{
			cwd: webDir,
			maxBuffer: MAX_BUFFER,
		},
	)
	return stdout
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

		// On-demand Tailwind CSS compilation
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
	await jsContext.dispose()
	process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
