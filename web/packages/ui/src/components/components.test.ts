import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { flush } from 'solid-js'
import * as v from 'valibot'
import { sampleSnapshot } from '../fixtures/sampleData'
import { SnapshotSchema } from '../schemas/models'
import {
	activeStrategyId,
	columnTasks,
	config,
	filteredTasks,
	initFromSnapshot,
	milestones,
	mode,
	resetFilters,
	setActiveStrategyId,
	setMilestoneFilter,
	setSearchQuery,
	strategies,
	tasks,
	togglePriorityFilter,
	toggleStateFilter,
	toggleTagFilter,
} from '../state/store'
import { formatBrowserDateTime } from '../utils/date'

describe('Sample Data & Component Logic Verification', () => {
	it('validates that sampleSnapshot conforms strictly to Valibot SnapshotSchema', () => {
		const result = v.safeParse(SnapshotSchema, sampleSnapshot)
		assert.equal(result.success, true)
		if (result.success) {
			assert.ok(result.output.tasks.length >= 200)
			assert.ok(result.output.milestones.length >= 6)
			assert.ok(result.output.strategies.length >= 10)
			assert.ok(result.output.glossary.length >= 14)
		}
	})

	it('initializes store with sampleSnapshot and partitions tasks into Kanban columns', () => {
		initFromSnapshot(sampleSnapshot)
		flush()

		assert.equal(mode(), 'static')
		assert.equal(config().project.name, 'Jokateko Kanban')
		assert.ok(tasks().length >= 200)
		assert.ok(milestones().length >= 6)
		assert.ok(strategies().length >= 10)

		const cols = columnTasks()
		assert.ok(cols.in_progress.length > 0)
		assert.ok(cols.ready.length > 0)
		assert.ok(cols.backlog.length > 0)
		assert.ok(cols.done.length > 0)
	})

	it('filters sample data accurately by query, tag, priority, and milestone', () => {
		initFromSnapshot(sampleSnapshot)
		flush()

		// 1. Text search
		setSearchQuery('oauth2')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, '260901-user-auth')

		// Clear search
		setSearchQuery('')
		flush()
		assert.equal(filteredTasks().length, tasks().length)

		// 2. Tag filter
		toggleTagFilter('security')
		flush()
		assert.equal(filteredTasks().length, 17)

		// 3. Priority filter
		togglePriorityFilter('critical')
		flush()
		assert.equal(filteredTasks().length, 5)

		// 4. Milestone filter
		setMilestoneFilter('m1-mvp-release')
		flush()
		assert.equal(filteredTasks().length, 2)

		// 5. State filter
		toggleStateFilter('in_progress')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, '260901-user-auth')
		toggleStateFilter('in_progress') // toggle off

		toggleStateFilter('backlog')
		flush()
		assert.equal(filteredTasks().length, 0)

		resetFilters()
		flush()
	})

	it('formats ISO datetime into browser localized format', () => {
		const formatted = formatBrowserDateTime('2026-09-02T05:30:00Z')
		assert.ok(formatted.length > 0)
		assert.ok(formatted.includes('2026'))
		assert.equal(formatBrowserDateTime(''), '')
		assert.equal(formatBrowserDateTime(null), '')
	})

	it('formats ISO datetime in an explicit locale', () => {
		assert.ok(
			formatBrowserDateTime('2026-09-02T12:00:00Z', 'fi-FI').includes(
				'2.9.2026',
			),
		)
		assert.ok(
			formatBrowserDateTime('2026-09-02T12:00:00Z', 'en-US').includes(
				'Sep 2, 2026',
			),
		)
	})

	it('clearing search query when milestone is selected shows all milestone tasks', () => {
		initFromSnapshot(sampleSnapshot)

		// Suppose user searched for a milestone name e.g. "Release" which doesn't match task titles
		setSearchQuery('Release')
		setMilestoneFilter('m1-mvp-release')
		flush()
		assert.equal(filteredTasks().length, 0)

		// Clearing search query (as done when selecting milestone from search)
		setSearchQuery('')
		flush()
		const expectedCount = sampleSnapshot.tasks.filter(
			(t) => t.milestone === 'm1-mvp-release',
		).length
		assert.equal(filteredTasks().length, expectedCount)
		assert.equal(
			filteredTasks().every((t) => t.milestone === 'm1-mvp-release'),
			true,
		)
		resetFilters()
		flush()
	})

	it('locates URL targeted strategy accurately in sample data', () => {
		initFromSnapshot(sampleSnapshot)
		setActiveStrategyId('strat-mobile-first-layout')
		flush()
		const target = strategies().find((s) => s.id === activeStrategyId())
		assert.notEqual(target, undefined)
		assert.equal(target?.tier, 2)
		assert.ok(target?.title.includes('Mobile-First'))
	})
})
