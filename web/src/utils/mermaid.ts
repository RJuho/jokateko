import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-preact'
import type { Mermaid } from 'mermaid'
import { h, render } from 'preact'
import { isDarkTheme } from '../state/theme'
import { attachDiagramZoom, type FitMode } from './diagramViewport'
import { loadMermaid } from './mermaidLoader'

let mermaidInitialized = false
let currentTheme: 'dark' | 'default' | null = null

function configureMermaid(mermaid: Mermaid, forceTheme?: 'dark' | 'default') {
	const theme = forceTheme || (isDarkTheme.peek() ? 'dark' : 'default')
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

type IconComponent = typeof ZoomIn

function iconButton(
	icon: IconComponent,
	label: string,
	testId: string,
	onClick: () => void,
): HTMLButtonElement {
	const btn = document.createElement('button')
	btn.type = 'button'
	btn.className = 'jk-btn'
	btn.setAttribute('data-variant', 'ghost')
	btn.setAttribute('data-size', 'xs')
	btn.setAttribute('data-shape', 'square')
	btn.title = label
	btn.setAttribute('aria-label', label)
	btn.setAttribute('data-testid', testId)
	render(h(icon, { class: 'jk-icon-sm' }), btn)
	btn.addEventListener('click', onClick)
	return btn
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
	trailing?: HTMLButtonElement,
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

	const toolbar = document.createElement('div')
	toolbar.className = 'mermaid-toolbar'
	toolbar.append(
		iconButton(ZoomIn, 'Zoom in diagram', 'mermaid-zoom-in', () =>
			zoom.zoomBy(1.25),
		),
		iconButton(ZoomOut, 'Zoom out diagram', 'mermaid-zoom-out', () =>
			zoom.zoomBy(1 / 1.25),
		),
		zoomResetBtn,
	)
	if (trailing) toolbar.append(trailing)

	return { viewport, inner, toolbar, zoom }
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
		diagram.zoom.destroy()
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
): Promise<void> {
	if (!container) return

	const mermaidBlocks = container.querySelectorAll<HTMLElement>(
		'pre > code.language-mermaid',
	)
	if (mermaidBlocks.length === 0) return

	// Runtime is loaded lazily, only once a diagram is actually on screen
	const mermaid = await loadMermaid()
	if (!mermaid) return
	configureMermaid(mermaid)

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
): Promise<void> {
	if (!container) return

	const rendered = container.querySelectorAll<HTMLElement>(
		'.mermaid-diagram[data-mermaid-source]',
	)
	if (rendered.length === 0) {
		await renderMermaidDiagrams(container)
		return
	}

	const mermaid = await loadMermaid()
	if (!mermaid) return

	// Force re-config with new theme
	currentTheme = null
	configureMermaid(mermaid)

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
