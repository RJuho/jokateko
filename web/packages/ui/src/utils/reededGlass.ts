export type RGB = [number, number, number]

export interface RectLike {
	left: number
	top: number
	right: number
	bottom: number
	width: number
	height: number
}

const DEFAULT_RGB: RGB = [96, 165, 250]
export const PROJECTION_RADIUS_PX = 42
const GLASS_SELECTOR = '.jk-glass-cell:not(:disabled), .jk-glass-search'

let cachedMeasureCtx: CanvasRenderingContext2D | null | undefined
let cachedColorCtx: CanvasRenderingContext2D | null | undefined

function getMeasureContext(): CanvasRenderingContext2D | null {
	if (cachedMeasureCtx !== undefined) {
		return cachedMeasureCtx
	}
	if (typeof document === 'undefined') {
		return null
	}
	const canvas = document.createElement('canvas')
	cachedMeasureCtx = canvas.getContext('2d')
	return cachedMeasureCtx
}

function getColorContext(): CanvasRenderingContext2D | null {
	if (cachedColorCtx !== undefined) {
		return cachedColorCtx
	}
	if (typeof document === 'undefined') {
		return null
	}
	const canvas = document.createElement('canvas')
	canvas.width = 1
	canvas.height = 1
	cachedColorCtx = canvas.getContext('2d', { willReadFrequently: true })
	return cachedColorCtx
}

export function clampRange(value: number, min: number, max: number): number {
	if (max < min) return min
	return Math.min(Math.max(value, min), max)
}

export function lerp(current: number, target: number, alpha: number): number {
	return current + (target - current) * alpha
}

export function lerpRgb(current: RGB, target: RGB, alpha: number): RGB {
	return [
		lerp(current[0], target[0], alpha),
		lerp(current[1], target[1], alpha),
		lerp(current[2], target[2], alpha),
	]
}

/** Euclidean distance from point `(x, y)` to the nearest edge of `rect` (0 if inside). */
export function rectDistanceToPoint(
	rect: RectLike,
	x: number,
	y: number,
): number {
	const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0
	const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0
	return Math.hypot(dx, dy)
}

/** Parses `#rgb`, `#rrggbb`, and `rgb(...)` / `rgba(...)` strings into `[r, g, b]`. */
export function parseCssColorToRgb(raw: string): RGB | null {
	const s = raw.trim()
	if (!s) return null

	const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s)
	if (hex3) {
		return [
			Number.parseInt(hex3[1] + hex3[1], 16),
			Number.parseInt(hex3[2] + hex3[2], 16),
			Number.parseInt(hex3[3] + hex3[3], 16),
		]
	}

	const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s)
	if (hex6) {
		return [
			Number.parseInt(hex6[1], 16),
			Number.parseInt(hex6[2], 16),
			Number.parseInt(hex6[3], 16),
		]
	}

	const rgb =
		/^rgba?\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)/i.exec(
			s,
		)
	if (rgb) {
		return [
			clampRange(Math.round(Number(rgb[1])), 0, 255),
			clampRange(Math.round(Number(rgb[2])), 0, 255),
			clampRange(Math.round(Number(rgb[3])), 0, 255),
		]
	}

	return null
}

function rasterizeColorToRgb(cssColor: string): RGB | null {
	const direct = parseCssColorToRgb(cssColor)
	if (direct) return direct
	const ctx = getColorContext()
	if (!ctx) return null
	ctx.clearRect(0, 0, 1, 1)
	ctx.fillStyle = '#000000'
	ctx.fillStyle = cssColor
	ctx.fillRect(0, 0, 1, 1)
	const data = ctx.getImageData(0, 0, 1, 1).data
	return [data[0], data[1], data[2]]
}

/**
 * Measures the pixel X coordinate of the text caret inside `input`, relative
 * to `container`'s left edge, clamped within the input's visible bounds.
 */
export function measureInputCaretX(
	input: HTMLInputElement,
	container: HTMLElement,
): number {
	const containerRect = container.getBoundingClientRect()
	const inputRect = input.getBoundingClientRect()
	const inputLeft = Math.max(0, inputRect.left - containerRect.left)
	const style =
		typeof getComputedStyle === 'function' ? getComputedStyle(input) : null
	const paddingLeft = style ? Number.parseFloat(style.paddingLeft) || 0 : 0
	const caretIndex = input.selectionStart ?? input.value.length
	const textBeforeCaret = input.value.slice(0, caretIndex)

	let textWidth = 0
	if (textBeforeCaret.length > 0) {
		const ctx = getMeasureContext()
		if (ctx && style) {
			ctx.font =
				style.font
				|| `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
			textWidth = ctx.measureText(textBeforeCaret).width
		} else {
			textWidth = textBeforeCaret.length * 7
		}
	}

	const rawX = inputLeft + paddingLeft + textWidth - input.scrollLeft
	const maxX = Math.min(containerRect.width, inputLeft + input.clientWidth)
	return Math.round(clampRange(rawX, inputLeft + paddingLeft, maxX))
}

/**
 * Positions the localized Reeded Glass spotlight around the text caret inside
 * a `.jk-glass-search` container, or clears it when `x` is null.
 */
export function setGlassSearchCaret(
	container: HTMLElement | null,
	x: number | null,
	y?: number,
): void {
	if (!container) return
	if (x === null) {
		container.removeAttribute('data-glass-caret')
		container.style.removeProperty('--glass-hover-color')
		return
	}
	const midY = y ?? Math.round(container.getBoundingClientRect().height / 2)
	container.style.setProperty('--glass-x', `${Math.max(0, Math.round(x))}px`)
	container.style.setProperty('--glass-y', `${Math.round(midY)}px`)
	container.style.removeProperty('--glass-hover-color')
	container.setAttribute('data-glass-caret', 'true')
}

function clearProjectedVars(el: HTMLElement): void {
	el.style.removeProperty('--glass-hover')
	el.style.removeProperty('--glass-hover-color')
	if (!el.hasAttribute('data-glass-caret')) {
		el.style.removeProperty('--glass-x')
		el.style.removeProperty('--glass-y')
	}
}

/**
 * Global self-terminating rAF engine for localized Reeded Glass spotlights.
 * Smoothly interpolates cursor position and RGB color across adjacent
 * `.jk-glass-cell` and `.jk-glass-search` controls (crossing 1px hairlines
 * seamlessly) and stops its animation loop once settled (0% idle CPU).
 */
export function initReededGlassEngine(): () => void {
	if (typeof window === 'undefined' || typeof document === 'undefined') {
		return () => {}
	}

	const colorCache = new Map<string, RGB>()
	let activeEls = new Set<HTMLElement>()
	let rafId = 0
	let lastTime = 0

	let pointerActive = false
	let lastPointerX = 0
	let lastPointerY = 0
	let hasPos = false
	let hasColor = false
	let targetX = 0
	let targetY = 0
	let curX = 0
	let curY = 0
	let curHover = 0
	let targetHover = 0
	let curRgb: RGB = [...DEFAULT_RGB]
	let targetRgb: RGB = [...DEFAULT_RGB]

	function resolveTargetRgb(el: HTMLElement): RGB {
		const themeKey = document.documentElement.getAttribute('data-theme') || ''
		const explicit = el.getAttribute('data-glass-color')?.trim()
		let cssColor = explicit || ''
		if (!cssColor) {
			const computed = getComputedStyle(el)
			cssColor = computed.getPropertyValue('--glass-color').trim()
		}
		if (!cssColor) {
			cssColor = getComputedStyle(document.documentElement)
				.getPropertyValue('--accent')
				.trim()
		}
		const varMatch = /^var\(\s*(--[^,\s)]+)/.exec(cssColor)
		if (varMatch) {
			cssColor = getComputedStyle(el).getPropertyValue(varMatch[1]).trim()
		}

		const cacheKey = `${themeKey}|${cssColor}`
		const cached = colorCache.get(cacheKey)
		if (cached) return cached

		const parsed = rasterizeColorToRgb(cssColor) ?? DEFAULT_RGB
		colorCache.set(cacheKey, parsed)
		return parsed
	}

	function clearAllProjected(): void {
		for (const el of activeEls) {
			clearProjectedVars(el)
		}
		activeEls = new Set()
	}

	function tick(now: number): void {
		rafId = 0
		const dt = lastTime > 0 ? clampRange((now - lastTime) / 16.67, 0.25, 3) : 1
		lastTime = now

		const posAlpha = 1 - 0.7 ** dt
		const colAlpha = 1 - 0.84 ** dt
		const fadeAlpha = 1 - 0.74 ** dt

		curX = lerp(curX, targetX, posAlpha)
		curY = lerp(curY, targetY, posAlpha)
		curRgb = lerpRgb(curRgb, targetRgb, colAlpha)
		curHover = lerp(curHover, targetHover, fadeAlpha)

		const maxRgbDiff = Math.max(
			Math.abs(curRgb[0] - targetRgb[0]),
			Math.abs(curRgb[1] - targetRgb[1]),
			Math.abs(curRgb[2] - targetRgb[2]),
		)
		const settled =
			Math.abs(curX - targetX) < 0.25
			&& Math.abs(curY - targetY) < 0.25
			&& Math.abs(curHover - targetHover) < 0.006
			&& maxRgbDiff < 0.6

		if (settled) {
			curX = targetX
			curY = targetY
			curRgb = [...targetRgb]
			curHover = targetHover
		}

		if (curHover <= 0.005) {
			clearAllProjected()
			if (settled && targetHover === 0) {
				hasPos = false
				hasColor = false
				lastTime = 0
				return
			}
		} else {
			const colorCss = `rgb(${Math.round(curRgb[0])} ${Math.round(curRgb[1])} ${Math.round(curRgb[2])})`
			const hoverStr = curHover.toFixed(3)
			const nextActive = new Set<HTMLElement>()
			const candidates = document.querySelectorAll<HTMLElement>(GLASS_SELECTOR)

			for (const el of candidates) {
				const rect = el.getBoundingClientRect()
				if (rect.width === 0 || rect.height === 0) continue
				const dist = rectDistanceToPoint(rect, curX, curY)
				if (dist > PROJECTION_RADIUS_PX) continue

				if (el.hasAttribute('data-glass-caret')) {
					// If pointer is outside the focused search box, keep its caret orb intact
					if (dist > 0) continue
					el.removeAttribute('data-glass-caret')
				}

				const lx = curX - rect.left
				const ly = curY - rect.top
				el.style.setProperty('--glass-x', `${lx.toFixed(1)}px`)
				el.style.setProperty('--glass-y', `${ly.toFixed(1)}px`)
				el.style.setProperty('--glass-hover', hoverStr)
				el.style.setProperty('--glass-hover-color', colorCss)
				nextActive.add(el)
			}

			for (const prev of activeEls) {
				if (!nextActive.has(prev)) {
					clearProjectedVars(prev)
				}
			}
			activeEls = nextActive
		}

		if (!settled) {
			rafId = requestAnimationFrame(tick)
		} else {
			lastTime = 0
		}
	}

	function scheduleFrame(): void {
		if (rafId === 0) {
			lastTime = 0
			rafId = requestAnimationFrame(tick)
		}
	}

	function applyHit(hit: HTMLElement | null, x: number, y: number): void {
		if (hit) {
			targetX = x
			targetY = y
			targetHover = 1
			const nextRgb = resolveTargetRgb(hit)
			targetRgb = nextRgb
			if (!hasPos) {
				curX = targetX
				curY = targetY
				hasPos = true
			}
			if (!hasColor) {
				curRgb = [...nextRgb]
				hasColor = true
			}
		} else {
			targetHover = 0
		}
	}

	function handlePointerMove(e: PointerEvent): void {
		if (e.pointerType === 'touch') return
		pointerActive = true
		lastPointerX = e.clientX
		lastPointerY = e.clientY
		const target = e.target as HTMLElement | null
		const hit = target?.closest?.<HTMLElement>(GLASS_SELECTOR) ?? null
		applyHit(hit, lastPointerX, lastPointerY)
		scheduleFrame()
	}

	function handleScroll(): void {
		if (!pointerActive) return
		const atPoint =
			typeof document.elementFromPoint === 'function'
				? (document.elementFromPoint(
						lastPointerX,
						lastPointerY,
					) as HTMLElement | null)
				: null
		const hit = atPoint?.closest?.<HTMLElement>(GLASS_SELECTOR) ?? null
		applyHit(hit, lastPointerX, lastPointerY)
		scheduleFrame()
	}

	function handleLeaveOrBlur(): void {
		pointerActive = false
		targetHover = 0
		scheduleFrame()
	}

	window.addEventListener('pointermove', handlePointerMove, { passive: true })
	window.addEventListener('scroll', handleScroll, {
		passive: true,
		capture: true,
	})
	document.addEventListener('mouseleave', handleLeaveOrBlur)
	window.addEventListener('blur', handleLeaveOrBlur)

	return () => {
		window.removeEventListener('pointermove', handlePointerMove)
		window.removeEventListener('scroll', handleScroll, { capture: true })
		document.removeEventListener('mouseleave', handleLeaveOrBlur)
		window.removeEventListener('blur', handleLeaveOrBlur)
		if (rafId !== 0) {
			cancelAnimationFrame(rafId)
			rafId = 0
		}
		clearAllProjected()
		colorCache.clear()
	}
}
