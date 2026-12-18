import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	loadSavedWorkspaces,
	removeWorkspace,
	type StorageLike,
	saveWorkspace,
} from './workspaces'

function memoryStorage(): StorageLike {
	const map = new Map<string, string>()
	return {
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => {
			map.set(k, v)
		},
	}
}

describe('PWA saved workspaces persistence', () => {
	const codeA = 'A'.repeat(43)
	const codeB = 'B'.repeat(43)

	it('saves, deduplicates, lists, and removes workspaces cleanly', () => {
		const storage = memoryStorage()
		assert.deepEqual(loadSavedWorkspaces(storage), [])

		const first = saveWorkspace(
			{
				name: 'Repo Alpha',
				authCode: codeA,
				signalingUrl: 'https://signal.example.com',
			},
			storage,
		)
		assert.equal(first.length, 1)
		assert.equal(first[0].name, 'Repo Alpha')

		const second = saveWorkspace(
			{
				name: 'Repo Beta',
				authCode: codeB,
				signalingUrl: '',
			},
			storage,
		)
		assert.equal(second.length, 2)
		assert.equal(second[0].name, 'Repo Beta')

		// Re-saving codeA updates its label and moves it to the top
		const updated = saveWorkspace(
			{
				name: 'Repo Alpha Renamed',
				authCode: codeA,
				signalingUrl: 'https://signal.example.com',
			},
			storage,
		)
		assert.equal(updated.length, 2)
		assert.equal(updated[0].name, 'Repo Alpha Renamed')

		const remaining = removeWorkspace(updated[0].id, storage)
		assert.equal(remaining.length, 1)
		assert.equal(remaining[0].name, 'Repo Beta')
	})

	it('returns empty list safely on corrupt or invalid JSON', () => {
		const storage = memoryStorage()
		storage.setItem('jokateko.pwa.workspaces.v1', '{not valid json')
		assert.deepEqual(loadSavedWorkspaces(storage), [])

		storage.setItem(
			'jokateko.pwa.workspaces.v1',
			JSON.stringify([{ id: '1', name: 'Bad', authCode: 'short' }]),
		)
		assert.deepEqual(loadSavedWorkspaces(storage), [])
	})
})
