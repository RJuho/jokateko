import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createUpdateScheduler, UPDATE_CHECK_INTERVAL_MS } from './updates'

describe('PWA update check scheduler', () => {
	it('checks immediately on startup, every 1 hour, and on visibility resume after >= 1 hour', () => {
		let currentTime = 1_000_000
		let checks = 0
		const intervalCallbacks: Array<() => void> = []
		let intervalMsUsed = 0
		let cleared = false

		const scheduler = createUpdateScheduler({
			checkUpdate: () => {
				checks++
			},
			now: () => currentTime,
			setIntervalFn: (fn, ms) => {
				intervalCallbacks.push(fn)
				intervalMsUsed = ms
				return 42
			},
			clearIntervalFn: () => {
				cleared = true
			},
		})

		// Startup triggers immediate check
		scheduler.start()
		assert.equal(checks, 1)
		assert.equal(intervalMsUsed, UPDATE_CHECK_INTERVAL_MS)
		assert.equal(UPDATE_CHECK_INTERVAL_MS, 3_600_000)

		// Visibility change before 1 hour does NOT re-check
		currentTime += 1_800_000
		scheduler.onVisibilityChange(true)
		assert.equal(checks, 1)

		// Hidden tab never checks
		currentTime += 3_600_000
		scheduler.onVisibilityChange(false)
		assert.equal(checks, 1)

		// Visible after >= 1 hour DOES check
		scheduler.onVisibilityChange(true)
		assert.equal(checks, 2)
		assert.equal(scheduler.getLastCheckedAt(), currentTime)

		// Periodic 1-hour timer fires check
		currentTime += UPDATE_CHECK_INTERVAL_MS
		intervalCallbacks[0]?.()
		assert.equal(checks, 3)

		// Stop cleans up timer and halts further visibility checks
		scheduler.stop()
		assert.equal(cleared, true)
		currentTime += UPDATE_CHECK_INTERVAL_MS * 2
		scheduler.onVisibilityChange(true)
		assert.equal(checks, 3)
	})
})
