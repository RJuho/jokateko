import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { createRoot, flush } from 'solid-js'
import { createClipboardCopy } from './createClipboardCopy'

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(
	globalThis,
	'navigator',
)

function mockClipboard(writeText: (text: string) => Promise<void>) {
	Object.defineProperty(globalThis, 'navigator', {
		configurable: true,
		value: { clipboard: { writeText } },
	})
}

describe('createClipboardCopy primitive', () => {
	let copiedValues: string[] = []

	beforeEach(() => {
		copiedValues = []
		mockClipboard(async (text: string) => {
			copiedValues.push(text)
		})
	})

	afterEach(() => {
		if (originalNavigatorDescriptor) {
			Object.defineProperty(
				globalThis,
				'navigator',
				originalNavigatorDescriptor,
			)
		} else {
			delete (globalThis as { navigator?: unknown }).navigator
		}
	})

	it('copies text, tracks copied state per key, and expires after duration', async () => {
		let dispose: (() => void) | undefined
		const state = createRoot((d) => {
			dispose = d
			return createClipboardCopy(30)
		})
		flush()

		assert.equal(state.copied(), false)
		assert.equal(state.copiedKey(), null)
		assert.equal(state.isCopied('task-1'), false)

		const ok = await state.copy('task-1', 'task-1')
		flush()

		assert.equal(ok, true)
		assert.deepEqual(copiedValues, ['task-1'])
		assert.equal(state.copied(), true)
		assert.equal(state.copiedKey(), 'task-1')
		assert.equal(state.isCopied('task-1'), true)
		assert.equal(state.isCopied('task-2'), false)

		await new Promise((resolve) => setTimeout(resolve, 60))
		flush()

		assert.equal(state.copied(), false)
		assert.equal(state.copiedKey(), null)
		dispose?.()
	})

	it('resets copied state and cancels pending timers cleanly', async () => {
		let dispose: (() => void) | undefined
		const state = createRoot((d) => {
			dispose = d
			return createClipboardCopy(200)
		})
		flush()

		await state.copy('hello')
		flush()
		assert.equal(state.copied(), true)

		state.reset()
		flush()
		assert.equal(state.copied(), false)
		assert.equal(state.copiedKey(), null)

		dispose?.()
	})

	it('returns false without marking copied when clipboard fails', async () => {
		mockClipboard(async () => {
			throw new Error('denied')
		})

		let dispose: (() => void) | undefined
		const state = createRoot((d) => {
			dispose = d
			return createClipboardCopy(30)
		})
		flush()

		const ok = await state.copy('secret')
		flush()

		assert.equal(ok, false)
		assert.equal(state.copied(), false)
		dispose?.()
	})

	it('cleans up timer on root disposal without leaving stale updates', async () => {
		let dispose: (() => void) | undefined
		const state = createRoot((d) => {
			dispose = d
			return createClipboardCopy(40)
		})
		flush()

		await state.copy('cleanup-test')
		flush()
		assert.equal(state.copied(), true)

		dispose?.()
		await new Promise((resolve) => setTimeout(resolve, 60))
		flush()
		assert.equal(state.copied(), true)
	})
})
