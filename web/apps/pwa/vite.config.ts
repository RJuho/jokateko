import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { transform, transformSourceNames } from '@solidjs/compiler'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const appDir = import.meta.dirname
const webDir = resolve(appDir, '../..')
const require = createRequire(import.meta.url)

interface MermaidRuntime {
	version: string
	integrity: string
	js: string
}

async function readMermaidRuntime(): Promise<MermaidRuntime> {
	const mermaidPkgPath = require.resolve('mermaid/package.json')
	const pkgDir = dirname(mermaidPkgPath)
	const pkgJson = JSON.parse(await readFile(mermaidPkgPath, 'utf-8')) as {
		version: string
	}
	const js = await readFile(resolve(pkgDir, 'dist/mermaid.min.js'), 'utf-8')
	const integrity = `sha384-${createHash('sha384').update(js).digest('base64')}`
	return { version: pkgJson.version, integrity, js }
}

/**
 * Lightweight Vite plugin using the native Oxc `@solidjs/compiler` (zero Babel),
 * matching `@jokateko/embedded`'s Solid 2.0 compilation pipeline.
 */
function solidCompilerPlugin(): Plugin {
	let isDev = false
	return {
		name: 'jokateko-solid-compiler',
		enforce: 'pre',
		configResolved(config) {
			isDev = config.command === 'serve'
		},
		async load(id) {
			const cleanId = id.split('?')[0]
			// Handle `import logoSvg from '../logo.svg' with { type: 'text' }` uniformly
			if (cleanId.endsWith('/packages/ui/src/logo.svg')) {
				const svg = await readFile(cleanId, 'utf-8')
				return `export default ${JSON.stringify(svg)};`
			}
			return null
		},
		transform(code, id) {
			const cleanId = id.split('?')[0]
			if (!/\.[tj]sx$/.test(cleanId)) {
				if (
					isDev
					&& cleanId.endsWith('.ts')
					&& !cleanId.includes('node_modules')
				) {
					const named = transformSourceNames(code, {
						filename: cleanId,
						root: webDir,
						locations: true,
					})
					return { code: named.code, map: null }
				}
				return null
			}

			const isNodeModule = /[\\/]node_modules[\\/]/.test(cleanId)
			const compiled = transform(code, {
				filename: cleanId,
				root: webDir,
				generate: 'dom',
				dev: isDev && !isNodeModule,
				sourceMap: false,
			})

			let out = compiled.code
			if (isDev && !isNodeModule) {
				out = transformSourceNames(out, {
					filename: cleanId,
					root: webDir,
					locations: true,
				}).code
			}

			return { code: out, map: null }
		},
	}
}

/**
 * Emits lockfile-pinned `mermaid.min.js` as `/assets/mermaid-<version>.min.js`
 * and injects `__MERMAID_VERSION__` and `__MERMAID_INTEGRITY__` for SRI verification.
 */
function mermaidAssetPlugin(runtime: MermaidRuntime): Plugin {
	const fileName = `assets/mermaid-${runtime.version}.min.js`
	return {
		name: 'jokateko-mermaid-asset',
		configureServer(server) {
			server.middlewares.use(`/${fileName}`, (_req, res) => {
				res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
				res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
				res.end(runtime.js)
			})
		},
		generateBundle() {
			this.emitFile({
				type: 'asset',
				fileName,
				source: runtime.js,
			})
		},
	}
}

const PWA_PRODUCTION_CSP =
	"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https: http://127.0.0.1:* http://localhost:* http://[::1]:*; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"

/**
 * Injects the production Content Security Policy meta tag on build only so Vite
 * dev server HMR remains unaffected. Placed early in <head> before any scripts
 * or subresource links so the browser enforces it for the entire document.
 */
function pwaCspPlugin(): Plugin {
	const referrerTag = '<meta name="referrer" content="no-referrer" />'
	const cspTag = `<meta http-equiv="Content-Security-Policy" content="${PWA_PRODUCTION_CSP}" />`
	return {
		name: 'jokateko-pwa-csp',
		apply: 'build',
		transformIndexHtml(html) {
			if (!html.includes(referrerTag)) {
				throw new Error(
					'Missing referrer meta anchor in index.html for production CSP injection',
				)
			}
			return html.replace(referrerTag, `${referrerTag}\n\t${cspTag}`)
		},
	}
}

export default defineConfig(async () => {
	const mermaid = await readMermaidRuntime()

	return {
		base: '/',
		define: {
			__MERMAID_VERSION__: JSON.stringify(mermaid.version),
			__MERMAID_INTEGRITY__: JSON.stringify(mermaid.integrity),
		},
		resolve: {
			conditions: ['solid', 'browser'],
		},
		optimizeDeps: {
			exclude: ['@jokateko/ui', '@lucide/solid'],
		},
		build: {
			outDir: 'dist',
			emptyOutDir: true,
			target: 'es2022',
			sourcemap: false,
		},
		plugins: [
			solidCompilerPlugin(),
			mermaidAssetPlugin(mermaid),
			pwaCspPlugin(),
			VitePWA({
				strategies: 'injectManifest',
				srcDir: 'src',
				filename: 'sw.ts',
				registerType: 'prompt',
				injectRegister: false,
				includeManifestIcons: false,
				manifest: {
					name: 'Jokateko',
					short_name: 'Jokateko',
					description:
						'A local, Markdown-driven Kanban board for developers and their AI agents.',
					start_url: '/',
					scope: '/',
					display: 'standalone',
					theme_color: '#1b1d22',
					background_color: '#1b1d22',
					icons: [
						{
							src: '/icon-192.png',
							sizes: '192x192',
							type: 'image/png',
						},
						{
							src: '/icon-512.png',
							sizes: '512x512',
							type: 'image/png',
						},
						{
							src: '/icon-maskable-512.png',
							sizes: '512x512',
							type: 'image/png',
							purpose: 'maskable',
						},
					],
				},
				injectManifest: {
					globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
					globIgnores: ['install.sh', 'jokateko/**', 'assets/mermaid-*.min.js'],
				},
			}),
		],
	}
})
