import { type LucideIcon, Maximize2, X, ZoomIn, ZoomOut } from '@lucide/solid'
import type { Mermaid } from 'mermaid'
import { mountIcon } from '../ui/renderIcon'
import { attachDiagramZoom, type FitMode } from './diagramViewport'
import { loadMermaid } from './mermaidLoader'

let mermaidInitialized = false
let currentTheme: 'dark' | 'default' | null = null

function configureMermaid(mermaid: Mermaid, forceTheme?: 'dark' | 'default') {
	const theme = forceTheme ?? 'default'
	if (mermaidInitialized && currentTheme === theme) {
		return
	}
	mermaid.initialize({
		startOnLoad: false,
		securityLevel: 'strict',
		theme,
		fontFamily: 'inherit',
		suppressErrorRendering: true,
	})
	mermaidInitialized = true
	currentTheme = theme
}

let diagramSeq = 0

interface MountedButton {
	button: HTMLButtonElement
	dispose: () => void
}

function iconButton(
	icon: LucideIcon,
	label: string,
	testId: string,
	onClick: () => void,
): MountedButton {
	const button = document.createElement('button')
	button.type = 'button'
	button.className = 'jk-btn'
	button.setAttribute('data-variant', 'ghost')
	button.setAttribute('data-size', 'xs')
	button.setAttribute('data-shape', 'square')
	button.title = label
	button.setAttribute('aria-label', label)
	button.setAttribute('data-testid', testId)
	const dispose = mountIcon(button, icon, {
		class: 'jk-icon-sm',
		'aria-hidden': 'true',
	})
	button.addEventListener('click', onClick)
	return { button, dispose }
}

function isOutsideRect(e: PointerEvent, el: HTMLElement): boolean {
	const r = el.getBoundingClientRect()
	return (
		e.clientX < r.left
		|| e.clientX > r.right
		|| e.clientY < r.top
		|| e.clientY > r.bottom
	)
}

/**
 * Builds a pan/zoom diagram viewport plus its toolbar (zoom in/out, reset
 * readout, and an optional trailing action such as fullscreen or close).
 */
function createZoomableDiagram(
	svgSource: string | HTMLElement,
	fit: FitMode,
	viewportClass: string,
	trailing?: MountedButton,
) {
	const viewport = document.createElement('div')
	viewport.className = viewportClass
		? `mermaid-viewport ${viewportClass}`
		: 'mermaid-viewport'
	viewport.tabIndex = 0
	viewport.setAttribute('role', 'group')
	viewport.setAttribute(
		'aria-label',
		'Diagram: drag or scroll to pan, Ctrl + wheel or + / - to zoom, 0 to reset',
	)

	const inner = document.createElement('div')
	inner.className = 'mermaid-inner'
	if (typeof svgSource === 'string') {
		inner.innerHTML = svgSource
	} else {
		for (const child of Array.from(svgSource.childNodes)) {
			inner.appendChild(child.cloneNode(true))
		}
	}
	viewport.appendChild(inner)

	const zoomResetBtn = document.createElement('button')
	zoomResetBtn.type = 'button'
	zoomResetBtn.className = 'jk-btn mermaid-zoom-readout'
	zoomResetBtn.setAttribute('data-variant', 'ghost')
	zoomResetBtn.setAttribute('data-size', 'xs')
	zoomResetBtn.title = 'Reset Zoom'
	zoomResetBtn.setAttribute('aria-label', 'Reset diagram zoom')
	zoomResetBtn.setAttribute('data-testid', 'mermaid-zoom-reset')
	zoomResetBtn.textContent = '100%'

	const zoom = attachDiagramZoom(viewport, inner, fit, (scale) => {
		zoomResetBtn.textContent = `${Math.round(scale * 100)}%`
	})
	zoomResetBtn.addEventListener('click', () => zoom.reset())

	const zoomInBtn = iconButton(
		ZoomIn,
		'Zoom in diagram',
		'mermaid-zoom-in',
		() => zoom.zoomBy(1.25),
	)
	const zoomOutBtn = iconButton(
		ZoomOut,
		'Zoom out diagram',
		'mermaid-zoom-out',
		() => zoom.zoomBy(1 / 1.25),
	)

	const disposers: (() => void)[] = [zoomInBtn.dispose, zoomOutBtn.dispose]
	if (trailing) {
		disposers.push(trailing.dispose)
	}

	const toolbar = document.createElement('div')
	toolbar.className = 'mermaid-toolbar'
	toolbar.append(zoomInBtn.button, zoomOutBtn.button, zoomResetBtn)
	if (trailing) toolbar.append(trailing.button)

	function destroy() {
		zoom.destroy()
		for (const dispose of disposers) {
			dispose()
		}
		disposers.length = 0
	}

	return { viewport, inner, toolbar, zoom, destroy }
}

function openDiagramLightbox(source: HTMLElement) {
	if (typeof document === 'undefined') return

	const opener =
		document.activeElement instanceof HTMLElement
			? document.activeElement
			: null

	const dialog = document.createElement('dialog')
	dialog.className = 'jk-dialog jk-dialog-lightbox'
	dialog.setAttribute('data-size', 'full')
	dialog.setAttribute('closedby', 'any')
	dialog.setAttribute('aria-label', 'Mermaid Diagram Fullscreen View')
	dialog.setAttribute('data-testid', 'mermaid-lightbox-dialog')

	const box = document.createElement('div')
	box.className = 'jk-dialog-box'
	box.setAttribute('data-testid', 'mermaid-lightbox-box')

	const closeBtn = iconButton(
		X,
		'Close fullscreen view',
		'mermaid-lightbox-close',
		() => dialog.close(),
	)
	const diagram = createZoomableDiagram(
		source,
		'contain',
		'mermaid-lightbox-viewport',
		closeBtn,
	)

	const header = document.createElement('div')
	header.className = 'jk-dialog-header'
	const title = document.createElement('span')
	title.className = 'jk-dialog-title'
	title.textContent = 'Architectural Diagram Preview'
	header.append(title, diagram.toolbar)

	box.append(header, diagram.viewport)
	dialog.append(box)

	dialog.addEventListener('close', () => {
		diagram.destroy()
		dialog.remove()
		if (opener?.isConnected) {
			opener.focus()
		}
	})

	// Safari fallback for `<dialog closedby="any">`
	if (
		typeof HTMLDialogElement !== 'undefined'
		&& !('closedBy' in HTMLDialogElement.prototype)
	) {
		let pressedOutside = false
		dialog.addEventListener('pointerdown', (e) => {
			pressedOutside = isOutsideRect(e, dialog)
		})
		dialog.addEventListener('pointerup', (e) => {
			if (pressedOutside && isOutsideRect(e, dialog)) {
				dialog.close()
			}
			pressedOutside = false
		})
	}

	document.body.appendChild(dialog)
	dialog.showModal()
	diagram.viewport.focus()
}

function createDiagramElement(svg: string, rawCode: string): HTMLElement {
	const wrapper = document.createElement('div')
	wrapper.className = 'mermaid-wrapper mermaid-diagram'
	wrapper.setAttribute('data-testid', 'mermaid-diagram')
	wrapper.setAttribute('data-mermaid-source', rawCode)

	const inner: { el?: HTMLElement } = {}
	const expandBtn = iconButton(
		Maximize2,
		'Expand diagram to fullscreen',
		'mermaid-expand-btn',
		() => {
			if (inner.el) {
				openDiagramLightbox(inner.el)
			}
		},
	)
	const diagram = createZoomableDiagram(svg, 'width', '', expandBtn)
	inner.el = diagram.inner

	wrapper.append(diagram.toolbar, diagram.viewport)
	return wrapper
}

/**
 * Renders all code.language-mermaid blocks within the given container element into SVG diagrams.
 * If a diagram fails to parse/render, the original <pre><code> block is preserved untouched.
 */
export async function renderMermaidDiagrams(
	container: HTMLElement,
	isDark?: boolean,
): Promise<void> {
	if (!container) return

	const mermaidBlocks = container.querySelectorAll<HTMLElement>(
		'pre > code.language-mermaid',
	)
	if (mermaidBlocks.length === 0) return

	// Runtime is loaded lazily, only once a diagram is actually on screen
	const mermaid = await loadMermaid()
	if (!mermaid) return
	const themeOverride =
		isDark !== undefined ? (isDark ? 'dark' : 'default') : undefined
	configureMermaid(mermaid, themeOverride)

	for (const codeEl of Array.from(mermaidBlocks)) {
		const preEl = codeEl.parentElement
		if (!preEl) continue

		if (preEl.getAttribute('data-mermaid-rendering') === 'true') continue
		preEl.setAttribute('data-mermaid-rendering', 'true')

		// Store raw source code on the pre element so theme switches can re-render it
		const rawCode =
			preEl.getAttribute('data-mermaid-source') || codeEl.textContent || ''
		if (!rawCode.trim()) continue

		preEl.setAttribute('data-mermaid-source', rawCode)

		const diagramId = `mermaid-svg-${Date.now()}-${++diagramSeq}`
		try {
			const { svg } = await mermaid.render(diagramId, rawCode)

			const wrapper = createDiagramElement(svg, rawCode)
			preEl.replaceWith(wrapper)
		} catch (err) {
			console.warn(
				'[Mermaid] Failed to parse diagram, retaining raw markdown block:',
				err,
			)
			// Retain preEl untouched as graceful fallback
		}
	}
}

/**
 * Re-renders existing Mermaid diagrams inside container (e.g. when theme changes).
 */
export async function reRenderMermaidDiagrams(
	container: HTMLElement,
	isDark?: boolean,
): Promise<void> {
	if (!container) return

	const rendered = container.querySelectorAll<HTMLElement>(
		'.mermaid-diagram[data-mermaid-source]',
	)
	if (rendered.length === 0) {
		await renderMermaidDiagrams(container, isDark)
		return
	}

	const mermaid = await loadMermaid()
	if (!mermaid) return

	// Force re-config with new theme
	currentTheme = null
	const themeOverride =
		isDark !== undefined ? (isDark ? 'dark' : 'default') : undefined
	configureMermaid(mermaid, themeOverride)

	for (const el of Array.from(rendered)) {
		const rawCode = el.getAttribute('data-mermaid-source') || ''
		if (!rawCode.trim()) continue

		const diagramId = `mermaid-svg-${Date.now()}-${++diagramSeq}`
		try {
			const { svg } = await mermaid.render(diagramId, rawCode)
			const inner = el.querySelector<HTMLElement>('.mermaid-inner')
			if (inner) {
				inner.innerHTML = svg
			} else {
				el.innerHTML = svg
			}
		} catch (err) {
			console.warn(
				'[Mermaid] Failed to re-render diagram on theme change:',
				err,
			)
		}
	}
}
