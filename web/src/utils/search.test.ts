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
})
