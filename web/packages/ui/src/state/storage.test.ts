import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { sampleSnapshot } from '../fixtures/sampleData'
import {
	clearStateFromStorage,
	loadStateFromStorage,
	STORAGE_KEY,
	saveStateToStorage,
} from './storage'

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

describe('LocalStorage State Persistence with Valibot', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	it('returns null when localStorage is empty', () => {
		assert.equal(loadStateFromStorage(), null)
	})

	it('saves and reloads valid snapshot state', () => {
		const saved = saveStateToStorage(sampleSnapshot)
		assert.equal(saved, true)

		const loaded = loadStateFromStorage()
		assert.notEqual(loaded, null)
		assert.equal(
			loaded?.snapshot?.config.project.name,
			sampleSnapshot.config.project.name,
		)
		assert.equal(loaded?.snapshot?.tasks.length, sampleSnapshot.tasks.length)
		assert.deepEqual(loaded?.warnings, [])
	})

	it('handles corrupt json gracefully with warnings', () => {
		localStorage.setItem(STORAGE_KEY, 'not-valid-json{{')
		const loaded = loadStateFromStorage()
		assert.notEqual(loaded, null)
		assert.equal(loaded?.snapshot, null)
		assert.ok((loaded?.warnings.length ?? 0) > 0)
	})

	it('handles schema validation errors with Valibot diagnostics', () => {
		localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify({
				config: { project: { name: 123 } }, // invalid: name should be string
				tasks: 'not-an-array', // invalid
			}),
		)
		const loaded = loadStateFromStorage()
		assert.notEqual(loaded, null)
		assert.ok((loaded?.warnings.length ?? 0) > 0)
	})

	it('clears state correctly', () => {
		saveStateToStorage(sampleSnapshot)
		assert.notEqual(localStorage.getItem(STORAGE_KEY), null)

		clearStateFromStorage()
		assert.equal(localStorage.getItem(STORAGE_KEY), null)
		assert.equal(loadStateFromStorage(), null)
	})
})
