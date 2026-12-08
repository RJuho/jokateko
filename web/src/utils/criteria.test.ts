import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { countCriteria, setCriterionChecked } from './criteria'

describe('countCriteria', () => {
	it('counts dash, star and plus checklist items', () => {
		const body = [
			'## Criteria',
			'- [ ] one',
			'* [x] two',
			'  + [X] nested three',
			'- not a checkbox',
			'-[ ] missing space',
		].join('\n')
		assert.deepEqual(countCriteria(body), {
			total_criteria: 3,
			completed_criteria: 2,
		})
	})

	it('returns zero for empty body', () => {
		assert.deepEqual(countCriteria(''), {
			total_criteria: 0,
			completed_criteria: 0,
		})
	})
})

describe('setCriterionChecked', () => {
	const body = '- [ ] a\ntext\n* [x] b\n- [ ] c'

	it('checks the n-th item', () => {
		assert.equal(
			setCriterionChecked(body, 3, true),
			'- [ ] a\ntext\n* [x] b\n- [x] c',
		)
	})

	it('unchecks the n-th item', () => {
		assert.equal(
			setCriterionChecked(body, 2, false),
			'- [ ] a\ntext\n* [ ] b\n- [ ] c',
		)
	})

	it('returns null for out-of-range index', () => {
		assert.equal(setCriterionChecked(body, 4, true), null)
	})
})
