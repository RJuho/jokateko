import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { flush } from 'solid-js'
import { sampleSnapshot } from '../fixtures/sampleData'
import { loadStateFromStorage, STORAGE_KEY } from './storage'
import { initFromSnapshot, persistCurrentState, upsertTask } from './store'

if (typeof globalThis.localStorage === 'undefined') {
	const store = new Map<string, string>()
	globalThis.localStorage = {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => store.set(key, String(value)),
		removeItem: (key: string) => store.delete(key),
		clear: () => store.clear(),
		key: (index: number) => Array.from(store.keys())[index] ?? null,
		get length() {
			return store.size
		},
	} as Storage
}

describe('persistCurrentState mode gating', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	it('writes localStorage in client mode with latest state even before flush', () => {
		initFromSnapshot(sampleSnapshot, [], 'client')
		persistCurrentState()
		assert.notEqual(localStorage.getItem(STORAGE_KEY), null)

		upsertTask({
			id: 'persisted-before-flush',
			title: 'Persisted Task',
			status: 'backlog',
			priority: 'medium',
			tags: [],
			summary: 'Check latest() persistence',
			dependencies: [],
			body: '',
			total_criteria: 0,
			completed_criteria: 0,
		})
		const loaded = loadStateFromStorage()
		assert.ok(
			loaded?.snapshot?.tasks.some((t) => t.id === 'persisted-before-flush'),
		)
		flush()
	})

	it('skips localStorage in live and static modes', () => {
		for (const m of ['live', 'static'] as const) {
			initFromSnapshot(sampleSnapshot, [], m)
			persistCurrentState()
			assert.equal(localStorage.getItem(STORAGE_KEY), null)
		}
		flush()
	})
})
