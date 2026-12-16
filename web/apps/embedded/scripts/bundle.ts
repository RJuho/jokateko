import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import * as esbuild from 'esbuild'
import { solidPlugin } from '../../../scripts/solid-plugin.ts'

const startTime = performance.now()
const appDir = resolve(import.meta.dirname, '..')
const webDir = resolve(appDir, '../..')
const require = createRequire(import.meta.url)
const cssEntryPath = require.resolve('@jokateko/ui/styles.css')
const templatePath = resolve(appDir, 'index.html')
const distDir = resolve(appDir, 'dist')
const distHtmlPath = resolve(distDir, 'index.html')

const EXPECTED_DIST_FILES = new Set([
	'index.html',
	'index.html.gz',
	'mermaid.min.js.gz',
	'mermaid.json',
	'script.sha256',
	'style.sha256',
	'hashes.json',
])

console.log('📦 Starting Jokateko single-file bundle build...')

// 1. Bundle and minify native CSS with esbuild
async function buildCSS(): Promise<string> {
	const result = await esbuild.build({
		entryPoints: [cssEntryPath],
		bundle: true,
		minify: true,
		write: false,
	})

	if (result.outputFiles.length === 0) {
		throw new Error('esbuild produced no CSS output files')
	}

	return result.outputFiles[0].text
}

interface MermaidRuntime {
	version: string
	integrity: string
	js: string
}

// Mermaid ships as its own runtime file instead of being bundled into the app:
// the published, self-contained dist/mermaid.min.js from the lockfile-pinned
// package. The same bytes are embedded in the binary (live mode), inlined or
// referenced on jsDelivr by `jokateko build --mermaidjs`, all verified by one
// SRI hash computed here.
async function readMermaidRuntime(): Promise<MermaidRuntime> {
	const mermaidPkgPath = require.resolve('mermaid/package.json')
	const pkgDir = dirname(mermaidPkgPath)
	const pkgJson = JSON.parse(await readFile(mermaidPkgPath, 'utf-8')) as {
		version: string
	}
	const { version } = pkgJson
	const js = await readFile(resolve(pkgDir, 'dist/mermaid.min.js'), 'utf-8')
	if (/<\/script/i.test(js)) {
		throw new Error('mermaid.min.js contains "</script" and cannot be inlined')
	}

	const integrity = `sha384-${createHash('sha384').update(js).digest('base64')}`

	return { version, integrity, js }
}

// 2. Compile JavaScript (Solid 2.0, Valibot, Router, UI)
async function buildJS(mermaid: MermaidRuntime): Promise<string> {
	const entrypoint = resolve(appDir, 'src/main.tsx')
	const result = await esbuild.build({
		entryPoints: [entrypoint],
		bundle: true,
		minify: true,
		format: 'iife',
		platform: 'browser',
		conditions: ['solid', 'browser'],
		plugins: [solidPlugin({ dev: false, root: webDir })],
		define: {
			'process.env.NODE_ENV': JSON.stringify('production'),
			__MERMAID_VERSION__: JSON.stringify(mermaid.version),
			__MERMAID_INTEGRITY__: JSON.stringify(mermaid.integrity),
		},
		drop: ['debugger'],
		write: false,
	})

	if (result.outputFiles.length === 0) {
		throw new Error('esbuild produced no output files')
	}

	return result.outputFiles[0].text
}

// 3. Assemble Single-File index.html
async function main() {
	if (!existsSync(templatePath)) {
		throw new Error(`HTML template not found at: ${templatePath}`)
	}

	const mermaid = await readMermaidRuntime()
	const [css, js] = await Promise.all([buildCSS(), buildJS(mermaid)])

	if (/<\/style/i.test(css)) {
		throw new Error('Compiled CSS contains "</style" and cannot be inlined')
	}
	if (/<\/script/i.test(js)) {
		throw new Error('Bundled JS contains "</script" and cannot be inlined')
	}

	const scriptSha256 = createHash('sha256').update(js).digest('base64')
	const styleSha256 = createHash('sha256').update(css).digest('base64')

	const scriptHash = `sha256-${scriptSha256}`
	const styleHash = `sha256-${styleSha256}`

	const jsGz = gzipSync(Buffer.from(js, 'utf-8'), { level: 9 })
	console.log(
		`   ✓ Native CSS bundled (${(css.length / 1024).toFixed(1)} KB) -> '${styleHash}'`,
	)
	console.log(
		`   ✓ Solid 2.0 SPA bundled (${(js.length / 1024).toFixed(1)} KB, gzipped: ${(jsGz.length / 1024).toFixed(1)} KB) -> '${scriptHash}'`,
	)

	const template = await readFile(templatePath, 'utf-8')

	// Replace stylesheet link with inlined <style> tag
	let output = template.replace(
		/<link\s+rel=["']stylesheet["']\s+href=["'][^"']+["']\s*\/?>/i,
		() => `<style>${css}</style>`,
	)
	if (output === template) {
		throw new Error(
			`Stylesheet <link rel="stylesheet"> tag not found in template: ${templatePath}`,
		)
	}

	// Ensure the payload placeholder is present inside jokateko-data script tag
	const placeholderScript = `<script id="jokateko-data" type="application/json">\n/* JOKATEKO_PAYLOAD_PLACEHOLDER */\n</script>`
	if (output.includes('id="jokateko-data"')) {
		output = output.replace(
			/<script\s+id=["']jokateko-data["'][^>]*>[\s\S]*?<\/script>/i,
			() => placeholderScript,
		)
	} else {
		// Fallback: inject right before app container
		output = output.replace(
			/<div\s+id=["']app["']/i,
			() => `${placeholderScript}\n  <div id="app"`,
		)
	}

	// Replace external script tag with inlined bundled JS
	const beforeJs = output
	output = output.replace(
		/<script\s+type=["']module["']\s+src=["'][^"']+["']\s*><\/script>/i,
		() => `<script>${js}</script>`,
	)
	if (output === beforeJs) {
		throw new Error(
			`Module <script type="module"> tag not found in template: ${templatePath}`,
		)
	}

	if (!existsSync(distDir)) {
		mkdirSync(distDir, { recursive: true })
	}

	// Remove any stale artifacts from previous builds (e.g. legacy bundled-packages.json)
	const existingEntries = await readdir(distDir)
	for (const entry of existingEntries) {
		if (!EXPECTED_DIST_FILES.has(entry)) {
			await rm(resolve(distDir, entry), { recursive: true, force: true })
		}
	}

	await writeFile(distHtmlPath, output, 'utf-8')
	const distGzPath = resolve(distDir, 'index.html.gz')
	const gzipped = gzipSync(Buffer.from(output, 'utf-8'), { level: 9 })
	await writeFile(distGzPath, gzipped)

	// Mermaid runtime: gzip only (embedded in the binary) plus its version and SRI hash
	await writeFile(
		resolve(distDir, 'mermaid.min.js.gz'),
		gzipSync(Buffer.from(mermaid.js, 'utf-8'), { level: 9 }),
	)
	await writeFile(
		resolve(distDir, 'mermaid.json'),
		JSON.stringify(
			{ version: mermaid.version, integrity: mermaid.integrity },
			null,
			2,
		),
		'utf-8',
	)

	await writeFile(resolve(distDir, 'script.sha256'), scriptHash, 'utf-8')
	await writeFile(resolve(distDir, 'style.sha256'), styleHash, 'utf-8')
	await writeFile(
		resolve(distDir, 'hashes.json'),
		JSON.stringify(
			{
				script_hash: `'${scriptHash}'`,
				style_hash: `'${styleHash}'`,
				script_sha256: scriptSha256,
				style_sha256: styleSha256,
			},
			null,
			2,
		),
		'utf-8',
	)

	console.log(
		`   ✓ Mermaid ${mermaid.version} runtime (${(mermaid.js.length / 1024).toFixed(1)} KB) -> '${mermaid.integrity}'`,
	)

	const duration = (performance.now() - startTime).toFixed(0)
	const rawSize = (output.length / 1024).toFixed(1)
	const gzSize = (gzipped.length / 1024).toFixed(1)

	console.log(
		`✅ Single-file bundle created: web/apps/embedded/dist/index.html (${rawSize} KB, gzipped: ${gzSize} KB in ${duration}ms)`,
	)
}

main().catch((err) => {
	console.error('❌ Bundle build failed:', err)
	process.exit(1)
})
