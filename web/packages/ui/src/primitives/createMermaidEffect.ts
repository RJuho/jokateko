import { createEffect } from 'solid-js'
import {
	renderMermaidDiagrams,
	reRenderMermaidDiagrams,
} from '../utils/mermaid'

/**
 * Store-free Solid 2.0 primitive that renders Mermaid code blocks inside the
 * container returned by `getElement` whenever `getSource` changes, and
 * re-renders existing diagrams when `isDark` flips.
 */
export function createMermaidEffect(
	getElement: () => HTMLElement | undefined,
	getSource: () => unknown,
	isDark: () => boolean,
): void {
	let lastDark: boolean | undefined
	let lastEl: HTMLElement | undefined
	let lastSource: unknown

	createEffect(
		() => [getElement(), getSource(), isDark()] as const,
		([el, source, dark]) => {
			if (!el) {
				lastEl = undefined
				return
			}
			const themeChanged = lastDark !== undefined && lastDark !== dark
			const contentChanged = el !== lastEl || source !== lastSource
			lastDark = dark
			lastEl = el
			lastSource = source

			if (contentChanged) {
				void renderMermaidDiagrams(el, dark)
			} else if (themeChanged) {
				void reRenderMermaidDiagrams(el, dark)
			}
		},
	)
}
