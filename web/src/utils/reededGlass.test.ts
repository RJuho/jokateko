import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	clampRange,
	initReededGlassEngine,
	lerp,
	lerpRgb,
	PROJECTION_RADIUS_PX,
	parseCssColorToRgb,
	rectDistanceToPoint,
	setGlassSearchCaret,
} from './reededGlass'

function createMockElement(
	rect = { left: 10, top: 20, width: 200, height: 48 },
) {
	const props = new Map<string, string>()
	const attrs = new Map<string, string>()
	return {
		props,
		attrs,
		getBoundingClientRect: () => rect,
		setAttribute(k: string, v: string) {
			attrs.set(k, v)
		},
		removeAttribute(k: string) {
			attrs.delete(k)
		},
		style: {
			setProperty(k: string, v: string) {
				props.set(k, v)
			},
			removeProperty(k: string) {
				props.delete(k)
			},
		},
	}
}

describe('Reeded Glass Aurora & Pointer Engine Helpers', () => {
	it('clamps and linearly interpolates numbers and RGB triples', () => {
		assert.equal(clampRange(50, 0, 100), 50)
		assert.equal(clampRange(-10, 0, 100), 0)
		assert.equal(clampRange(150, 0, 100), 100)
		assert.equal(clampRange(25, 40, 20), 40)

		assert.equal(lerp(0, 100, 0.25), 25)
		assert.deepEqual(lerpRgb([0, 100, 200], [100, 200, 0], 0.5), [50, 150, 100])
	})

	it('parses hex and rgb CSS color strings accurately', () => {
		assert.deepEqual(parseCssColorToRgb('#fff'), [255, 255, 255])
		assert.deepEqual(parseCssColorToRgb('#38bdf8'), [56, 189, 248])
		assert.deepEqual(parseCssColorToRgb('rgb(16, 185, 129)'), [16, 185, 129])
		assert.deepEqual(parseCssColorToRgb('rgb(239 68 68 / 0.8)'), [239, 68, 68])
		assert.equal(parseCssColorToRgb(''), null)
		assert.equal(parseCssColorToRgb('not-a-color'), null)
	})

	it('computes Euclidean distance from point to rect edge (0 when inside)', () => {
		const rect = {
			left: 100,
			top: 50,
			right: 200,
			bottom: 90,
			width: 100,
			height: 40,
		}
		assert.equal(rectDistanceToPoint(rect, 150, 70), 0)
		assert.equal(rectDistanceToPoint(rect, 90, 70), 10)
		assert.equal(rectDistanceToPoint(rect, 200, 105), 15)
		assert.equal(rectDistanceToPoint(rect, 97, 46), 5)
	})

	it('toggles localized search caret spotlight attributes cleanly', () => {
		const container = createMockElement()
		setGlassSearchCaret(container as unknown as HTMLElement, 142.4)
		assert.equal(container.props.get('--glass-x'), '142px')
		assert.equal(container.props.get('--glass-y'), '24px')
		assert.equal(container.attrs.get('data-glass-caret'), 'true')

		setGlassSearchCaret(container as unknown as HTMLElement, null)
		assert.equal(container.attrs.has('data-glass-caret'), false)
	})

	it('re-evaluates hit-testing and projected coordinates on horizontal scroll', () => {
		const g = globalThis as Record<string, unknown>
		const prevWindow = g.window
		const prevDocument = g.document
		const prevRaf = g.requestAnimationFrame
		const prevCancelRaf = g.cancelAnimationFrame
		const prevGetComputedStyle = g.getComputedStyle

		const winListeners = new Map<
			string,
			Array<{ fn: (e: unknown) => void; capture: boolean }>
		>()
		const docListeners = new Map<string, Array<(e: unknown) => void>>()
		const rafQueue = new Map<number, (now: number) => void>()
		let nextRafId = 1

		function makeGlassButton(
			initialRect: {
				left: number
				top: number
				right: number
				bottom: number
				width: number
				height: number
			},
			color: string,
		) {
			let rect = { ...initialRect }
			const props = new Map<string, string>()
			const attrs = new Map<string, string>([['data-glass-color', color]])
			const el = {
				props,
				attrs,
				setRect(next: typeof rect) {
					rect = { ...next }
				},
				getBoundingClientRect: () => rect,
				getAttribute: (k: string) => attrs.get(k) ?? null,
				hasAttribute: (k: string) => attrs.has(k),
				setAttribute: (k: string, v: string) => {
					attrs.set(k, v)
				},
				removeAttribute: (k: string) => {
					attrs.delete(k)
				},
				closest: () => el,
				style: {
					setProperty(k: string, v: string) {
						props.set(k, v)
					},
					removeProperty(k: string) {
						props.delete(k)
					},
				},
			}
			return el
		}

		const btnA = makeGlassButton(
			{ left: 0, top: 0, right: 100, bottom: 36, width: 100, height: 36 },
			'#ef4444',
		)
		const btnB = makeGlassButton(
			{ left: 200, top: 0, right: 300, bottom: 36, width: 100, height: 36 },
			'#10b981',
		)
		const allButtons = [btnA, btnB]
		let hitEl: unknown = btnA

		g.window = {
			addEventListener(
				type: string,
				fn: (e: unknown) => void,
				opts?: boolean | { capture?: boolean },
			) {
				const capture =
					typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
				const list = winListeners.get(type) ?? []
				list.push({ fn, capture })
				winListeners.set(type, list)
			},
			removeEventListener(
				type: string,
				fn: (e: unknown) => void,
				opts?: boolean | { capture?: boolean },
			) {
				const capture =
					typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
				const list = winListeners.get(type) ?? []
				winListeners.set(
					type,
					list.filter(
						(entry) => !(entry.fn === fn && entry.capture === capture),
					),
				)
			},
		}

		g.document = {
			documentElement: {
				getAttribute: () => 'sunset',
			},
			addEventListener(type: string, fn: (e: unknown) => void) {
				const list = docListeners.get(type) ?? []
				list.push(fn)
				docListeners.set(type, list)
			},
			removeEventListener(type: string, fn: (e: unknown) => void) {
				const list = docListeners.get(type) ?? []
				docListeners.set(
					type,
					list.filter((entry) => entry !== fn),
				)
			},
			querySelectorAll: () => allButtons,
			elementFromPoint: () => hitEl,
		}

		g.getComputedStyle = () => ({
			getPropertyValue: () => '',
		})

		g.requestAnimationFrame = (cb: (now: number) => void) => {
			const id = nextRafId++
			rafQueue.set(id, cb)
			return id
		}

		g.cancelAnimationFrame = (id: number) => {
			rafQueue.delete(id)
		}

		function flushFrames(maxFrames = 60) {
			let t = 16
			for (let i = 0; i < maxFrames && rafQueue.size > 0; i++) {
				const entries = Array.from(rafQueue.entries())
				rafQueue.clear()
				for (const [, cb] of entries) {
					cb(t)
				}
				t += 16
			}
		}

		try {
			assert.equal(PROJECTION_RADIUS_PX, 42)
			const cleanup = initReededGlassEngine()

			// Verify capture-phase scroll listener was attached
			const scrollListeners = winListeners.get('scroll') ?? []
			assert.equal(scrollListeners.length, 1)
			assert.equal(scrollListeners[0].capture, true)

			// 1. Move stationary pointer over btnA at (50, 18) and let engine settle
			for (const { fn } of winListeners.get('pointermove') ?? []) {
				fn({ pointerType: 'mouse', clientX: 50, clientY: 18, target: btnA })
			}
			flushFrames()

			assert.equal(btnA.props.get('--glass-x'), '50.0px')
			assert.equal(btnA.props.get('--glass-y'), '18.0px')
			assert.equal(btnA.props.get('--glass-hover'), '1.000')
			assert.equal(btnA.props.get('--glass-hover-color'), 'rgb(239 68 68)')
			assert.equal(btnB.props.has('--glass-hover'), false)

			// 2. Simulate horizontal scroll: btnA scrolls far left, btnB scrolls under pointer (50, 18)
			btnA.setRect({
				left: -200,
				top: 0,
				right: -100,
				bottom: 36,
				width: 100,
				height: 36,
			})
			btnB.setRect({
				left: 0,
				top: 0,
				right: 100,
				bottom: 36,
				width: 100,
				height: 36,
			})
			hitEl = btnB

			for (const { fn } of winListeners.get('scroll') ?? []) {
				fn({})
			}
			flushFrames()

			// btnA cleared; btnB now holds spotlight at (50, 18) with btnB's green color
			assert.equal(btnA.props.has('--glass-hover'), false)
			assert.equal(btnA.props.has('--glass-x'), false)
			assert.equal(btnB.props.get('--glass-x'), '50.0px')
			assert.equal(btnB.props.get('--glass-y'), '18.0px')
			assert.equal(btnB.props.get('--glass-hover'), '1.000')
			assert.equal(btnB.props.get('--glass-hover-color'), 'rgb(16 185 129)')

			// 3. Cleanup removes capture scroll listener and clears projected vars
			cleanup()
			assert.equal((winListeners.get('scroll') ?? []).length, 0)
			assert.equal(btnB.props.has('--glass-hover'), false)
		} finally {
			g.window = prevWindow
			g.document = prevDocument
			g.requestAnimationFrame = prevRaf
			g.cancelAnimationFrame = prevCancelRaf
			g.getComputedStyle = prevGetComputedStyle
		}
	})
})
