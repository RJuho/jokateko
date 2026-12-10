import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { transform, transformSourceNames } from '@solidjs/compiler'
import type * as esbuild from 'esbuild'

export interface SolidPluginOptions {
	dev?: boolean
	root?: string
}

/**
 * esbuild plugin that compiles Solid 2.0 JSX/TSX with the native Oxc
 * `@solidjs/compiler`. In dev mode it also runs `transformSourceNames` on
 * project `.ts`/`.tsx` modules so Solid's diagnostics report signal names and
 * exact `file:line:col` locations.
 */
export function solidPlugin(options: SolidPluginOptions = {}): esbuild.Plugin {
	const dev = options.dev ?? false
	const root = options.root ? resolve(options.root) : process.cwd()

	return {
		name: 'solid-compiler',
		setup(build) {
			// Compile all .tsx and .jsx files (including Solid source packages like @lucide/solid)
			build.onLoad({ filter: /\.[tj]sx$/ }, async (args) => {
				const source = await readFile(args.path, 'utf8')
				const isNodeModule = /[\\/]node_modules[\\/]/.test(args.path)
				const compiled = transform(source, {
					filename: args.path,
					root,
					generate: 'dom',
					dev: dev && !isNodeModule,
					sourceMap: false,
				})

				let code = compiled.code
				if (dev && !isNodeModule) {
					code = transformSourceNames(code, {
						filename: args.path,
						root,
						locations: true,
					}).code
				}

				const ext = extname(args.path)
				return {
					contents: code,
					loader: ext === '.tsx' ? 'ts' : 'js',
				}
			})

			// In dev mode, also annotate plain .ts modules under the project with
			// signal/memo source names so diagnostics point to exact lines.
			if (dev) {
				build.onLoad({ filter: /\.ts$/ }, async (args) => {
					if (/[\\/]node_modules[\\/]/.test(args.path)) {
						return null
					}
					const source = await readFile(args.path, 'utf8')
					const named = transformSourceNames(source, {
						filename: args.path,
						root,
						locations: true,
					})
					return {
						contents: named.code,
						loader: 'ts',
					}
				})
			}
		},
	}
}
