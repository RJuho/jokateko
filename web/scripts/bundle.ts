import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import * as esbuild from 'esbuild'

const execFileAsync = promisify(execFile)
const MAX_BUFFER = 16 * 1024 * 1024

const startTime = performance.now()
const webDir = resolve(import.meta.dirname, '..')
const tailwindBin = resolve(webDir, 'node_modules/.bin/tailwindcss')
const templatePath = resolve(webDir, 'index.html')
const distDir = resolve(webDir, 'dist')
const distHtmlPath = resolve(distDir, 'index.html')

console.log('📦 Starting Jokateko single-file bundle build...')

// 1. Compile Tailwind CSS
async function buildCSS(): Promise<string> {
	try {
		const { stdout } = await execFileAsync(
			tailwindBin,
			['-i', 'src/styles.css', '--minify'],
			{
				cwd: webDir,
				maxBuffer: MAX_BUFFER,
			},
		)
		return stdout
	} catch (err) {
		const stderr =
			err && typeof err === 'object' && 'stderr' in err ? err.stderr : ''
		throw new Error(
			`Tailwind CSS compilation failed:\n${stderr || String(err)}`,
		)
	}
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
	const pkgDir = resolve(webDir, 'node_modules/mermaid')
	const pkgJson = JSON.parse(
		await readFile(resolve(pkgDir, 'package.json'), 'utf-8'),
	) as { version: string }
	const { version } = pkgJson
	const js = await readFile(resolve(pkgDir, 'dist/mermaid.min.js'), 'utf-8')
	if (/<\/script/i.test(js)) {
		throw new Error('mermaid.min.js contains "</script" and cannot be inlined')
	}

	const integrity = `sha384-${createHash('sha384').update(js).digest('base64')}`

	return { version, integrity, js }
}

// 2. Compile JavaScript (Preact, Signals, Valibot, Router, UI)
async function buildJS(mermaid: MermaidRuntime): Promise<string> {
	const entrypoint = resolve(webDir, 'src/main.tsx')
	const result = await esbuild.build({
		entryPoints: [entrypoint],
		bundle: true,
		minify: true,
		format: 'iife',
		platform: 'browser',
		jsx: 'automatic',
		jsxImportSource: 'preact',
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

	console.log(
		`   ✓ Tailwind CSS compiled (${(css.length / 1024).toFixed(1)} KB) -> '${styleHash}'`,
	)
	console.log(
		`   ✓ Preact SPA bundled (${(js.length / 1024).toFixed(1)} KB) -> '${scriptHash}'`,
	)

	const template = await readFile(templatePath, 'utf-8')

	// Replace stylesheet link with inlined <style> tag
	let output = template.replace(
		/<link\s+rel=["']stylesheet["']\s+href=["'][^"']+["']\s*\/?>/i,
		() => `<style>${css}</style>`,
	)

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
	output = output.replace(
		/<script\s+type=["']module["']\s+src=["'][^"']+["']\s*><\/script>/i,
		() => `<script>${js}</script>`,
	)

	if (!existsSync(distDir)) {
		mkdirSync(distDir, { recursive: true })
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
		`✅ Single-file bundle created: web/dist/index.html (${rawSize} KB, gzipped: ${gzSize} KB in ${duration}ms)`,
	)
}

main().catch((err) => {
	console.error('❌ Bundle build failed:', err)
	process.exit(1)
})
