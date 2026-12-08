import { existsSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const EXTENSIONS = ['.ts', '.tsx', '/index.ts', '/index.tsx']

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (
			context.parentURL
			&& (specifier.startsWith('./') || specifier.startsWith('../'))
		) {
			try {
				return nextResolve(specifier, context)
			} catch (err) {
				const code = err && typeof err === 'object' ? err.code : undefined
				if (
					code !== 'ERR_MODULE_NOT_FOUND'
					&& code !== 'ERR_UNSUPPORTED_DIR_IMPORT'
				) {
					throw err
				}
				for (const ext of EXTENSIONS) {
					const candidate = `${specifier}${ext}`
					const candidateUrl = new URL(candidate, context.parentURL)
					const filePath = fileURLToPath(candidateUrl)
					if (existsSync(filePath) && statSync(filePath).isFile()) {
						return nextResolve(candidate, context)
					}
				}
				throw err
			}
		}
		return nextResolve(specifier, context)
	},
})
