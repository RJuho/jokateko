import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createModalCloseTracker } from './modalClose'

describe('createModalCloseTracker', () => {
	it('suppresses onClose when dialog.close() dispatches close asynchronously', async () => {
		const tracker = createModalCloseTracker()
		let onCloseCalls = 0
		let dialogOpen = true

		// Simulate HTML <dialog>.close(): sets open=false synchronously and queues 'close' task
		function simulateProgrammaticClose(): Promise<void> {
			tracker.beginProgrammaticClose()
			dialogOpen = false
			return new Promise((resolve) => {
				setTimeout(() => {
					if (tracker.consumeClose(dialogOpen)) {
						onCloseCalls += 1
					}
					resolve()
				}, 0)
			})
		}

		await simulateProgrammaticClose()
		assert.equal(onCloseCalls, 0)

		// Subsequent user-initiated close (e.g. Escape / backdrop) must still fire onClose
		tracker.notifyOpen()
		dialogOpen = true
		dialogOpen = false
		assert.equal(tracker.consumeClose(dialogOpen), true)
	})

	it('ignores stale queued close events if the dialog re-opened before close fired', async () => {
		const tracker = createModalCloseTracker()
		let onCloseCalls = 0
		let dialogOpen = true

		tracker.beginProgrammaticClose()
		dialogOpen = false

		const staleCloseTask = new Promise<void>((resolve) => {
			setTimeout(() => {
				if (tracker.consumeClose(dialogOpen)) {
					onCloseCalls += 1
				}
				resolve()
			}, 0)
		})

		// Dialog re-opens before the queued close event runs
		tracker.notifyOpen()
		dialogOpen = true

		await staleCloseTask
		assert.equal(onCloseCalls, 0)

		// A later real user dismissal still fires onClose
		dialogOpen = false
		assert.equal(tracker.consumeClose(dialogOpen), true)
	})
})
