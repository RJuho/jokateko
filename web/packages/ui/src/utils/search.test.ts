import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { matchesQuery, normalizeQuery } from './search'

describe('matchesQuery', () => {
	const item = {
		id: 'task-42',
		title: 'Fix Login',
		summary: 'Session bug',
		body: 'Details about OAuth',
		tags: ['Backend'],
	}

	it('matches every field case-insensitively', () => {
		for (const q of ['task-42', 'login', 'SESSION', 'oauth', 'backend']) {
			assert.equal(matchesQuery(item, normalizeQuery(q)), true)
		}
	})

	it('empty query matches', () => {
		assert.equal(matchesQuery(item, normalizeQuery('   ')), true)
	})

	it('rejects non-matching query', () => {
		assert.equal(matchesQuery(item, normalizeQuery('frontend')), false)
	})

	it('tolerates missing optional fields', () => {
		assert.equal(matchesQuery({ id: 'x', title: 'Y' }, 'z'), false)
	})

	it('matches decision question, answer, option labels, and option descriptions', () => {
		const decision = {
			id: '261216-storage-choice',
			title: 'Pick cache engine',
			summary: 'Caching trade-offs',
			question: 'Should we keep SQLite WAL enabled?',
			answer: 'Proceed with in-memory LRU.',
			options: [
				{
					id: 'opt-a',
					label: 'SQLite WAL',
					description: 'Durable on disk across restarts',
				},
				{
					id: 'opt-b',
					label: 'Volatile Map',
					description: 'Fast ephemeral lookup table',
				},
			],
			tags: ['database'],
		}

		for (const q of [
			'261216-storage-choice',
			'cache engine',
			'trade-offs',
			'wal enabled',
			'in-memory lru',
			'volatile map',
			'ephemeral lookup',
			'database',
		]) {
			assert.equal(
				matchesQuery(decision, normalizeQuery(q)),
				true,
				`expected match for ${q}`,
			)
		}
		assert.equal(matchesQuery(decision, normalizeQuery('redis')), false)
	})
})
