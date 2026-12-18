import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FEATURE_TABS, resolveNextTabIndex } from './featureTabs'

describe('FEATURE_TABS', () => {
	it('defines the five core feature tabs in order', () => {
		assert.deepEqual(
			FEATURE_TABS.map((tab) => tab.id),
			['tasks', 'calendar', 'decisions', 'strategies', 'glossary'],
		)
	})

	it('includes highlights and summary copy for every tab', () => {
		for (const tab of FEATURE_TABS) {
			assert.ok(tab.label.length > 0)
			assert.ok(tab.summary.length > 0)
			assert.equal(tab.highlights.length, 4)
			for (const item of tab.highlights) {
				assert.ok(item.title.length > 0)
				assert.ok(item.detail.length > 0)
			}
		}
	})
})

describe('resolveNextTabIndex', () => {
	it('navigates vertically with ArrowDown and ArrowUp with wrap-around', () => {
		assert.equal(resolveNextTabIndex(0, 'ArrowDown', 5, 'vertical'), 1)
		assert.equal(resolveNextTabIndex(4, 'ArrowDown', 5, 'vertical'), 0)
		assert.equal(resolveNextTabIndex(0, 'ArrowUp', 5, 'vertical'), 4)
		assert.equal(resolveNextTabIndex(2, 'ArrowUp', 5, 'vertical'), 1)
		assert.equal(resolveNextTabIndex(1, 'ArrowRight', 5, 'vertical'), null)
		assert.equal(resolveNextTabIndex(1, 'ArrowLeft', 5, 'vertical'), null)
	})

	it('navigates horizontally with ArrowRight and ArrowLeft with wrap-around', () => {
		assert.equal(resolveNextTabIndex(0, 'ArrowRight', 5, 'horizontal'), 1)
		assert.equal(resolveNextTabIndex(4, 'ArrowRight', 5, 'horizontal'), 0)
		assert.equal(resolveNextTabIndex(0, 'ArrowLeft', 5, 'horizontal'), 4)
		assert.equal(resolveNextTabIndex(3, 'ArrowLeft', 5, 'horizontal'), 2)
		assert.equal(resolveNextTabIndex(1, 'ArrowDown', 5, 'horizontal'), null)
		assert.equal(resolveNextTabIndex(1, 'ArrowUp', 5, 'horizontal'), null)
	})

	it('supports Home and End in both orientations', () => {
		assert.equal(resolveNextTabIndex(3, 'Home', 5, 'vertical'), 0)
		assert.equal(resolveNextTabIndex(1, 'End', 5, 'vertical'), 4)
		assert.equal(resolveNextTabIndex(2, 'Home', 5, 'horizontal'), 0)
		assert.equal(resolveNextTabIndex(0, 'End', 5, 'horizontal'), 4)
	})

	it('ignores unrelated keys and empty lists', () => {
		assert.equal(resolveNextTabIndex(0, 'Enter', 5, 'vertical'), null)
		assert.equal(resolveNextTabIndex(0, 'ArrowDown', 0, 'vertical'), null)
	})
})
