import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createMemo, createRoot, createSignal, flush } from 'solid-js'
import {
	compareDecisionsForList,
	getNextWaitingDecisions,
	type SortableDecision,
} from './decisions'

describe('compareDecisionsForList', () => {
	it('orders decisions by status priority: pending, answered, resolved, dismissed', () => {
		const items: SortableDecision[] = [
			{
				id: 'd-dismissed',
				status: 'dismissed',
				created_at: '2026-12-17T10:00:00Z',
			},
			{
				id: 'd-resolved',
				status: 'resolved',
				created_at: '2026-12-17T10:00:00Z',
			},
			{
				id: 'd-answered',
				status: 'answered',
				created_at: '2026-12-17T10:00:00Z',
			},
			{
				id: 'd-pending',
				status: 'pending',
				created_at: '2026-12-17T10:00:00Z',
			},
		]

		const sorted = [...items].sort(compareDecisionsForList)
		assert.deepEqual(
			sorted.map((d) => d.id),
			['d-pending', 'd-answered', 'd-resolved', 'd-dismissed'],
		)
	})

	it('orders same-status decisions by changed_at/created_at descending, then id ascending', () => {
		const items: SortableDecision[] = [
			{
				id: 'd-older',
				status: 'pending',
				created_at: '2026-12-16T08:00:00Z',
			},
			{
				id: 'd-tie-b',
				status: 'pending',
				created_at: '2026-12-17T08:00:00Z',
				changed_at: '2026-12-17T09:00:00Z',
			},
			{
				id: 'd-tie-a',
				status: 'pending',
				created_at: '2026-12-17T07:00:00Z',
				changed_at: '2026-12-17T09:00:00Z',
			},
			{
				id: 'd-newest',
				status: 'pending',
				created_at: '2026-12-17T11:00:00Z',
			},
		]

		const sorted = [...items].sort(compareDecisionsForList)
		assert.deepEqual(
			sorted.map((d) => d.id),
			['d-newest', 'd-tie-a', 'd-tie-b', 'd-older'],
		)
	})
})

describe('getNextWaitingDecisions', () => {
	it('returns only other pending decisions sorted identically to the list view', () => {
		const all: SortableDecision[] = [
			{
				id: 'dec-current',
				status: 'pending',
				created_at: '2026-12-17T12:00:00Z',
			},
			{
				id: 'dec-answered',
				status: 'answered',
				created_at: '2026-12-17T13:00:00Z',
			},
			{
				id: 'dec-wait-old',
				status: 'pending',
				created_at: '2026-12-16T09:00:00Z',
			},
			{
				id: 'dec-wait-new',
				status: 'pending',
				created_at: '2026-12-17T10:00:00Z',
			},
			{
				id: 'dec-resolved',
				status: 'resolved',
				created_at: '2026-12-17T14:00:00Z',
			},
		]

		const next = getNextWaitingDecisions(all, 'dec-current')
		assert.deepEqual(
			next.map((d) => d.id),
			['dec-wait-new', 'dec-wait-old'],
		)
	})

	it('returns an empty list when no other pending decisions remain', () => {
		const all: SortableDecision[] = [
			{
				id: 'dec-current',
				status: 'answered',
				created_at: '2026-12-17T12:00:00Z',
			},
			{
				id: 'dec-done',
				status: 'resolved',
				created_at: '2026-12-17T11:00:00Z',
			},
		]

		assert.deepEqual(getNextWaitingDecisions(all, 'dec-current'), [])
	})
})

describe('post-submit justSubmitted reset semantics (Solid 2.0)', () => {
	it('preserves justSubmitted when the same decision updates status and resets when id changes', () => {
		const { setDecision, justSubmitted, setJustSubmitted, dispose } =
			createRoot((disposeRoot) => {
				const [decision, setDec] = createSignal<SortableDecision>({
					id: 'dec-1',
					status: 'pending',
					created_at: '2026-12-17T09:00:00Z',
				})
				const decisionId = createMemo(() => decision().id)
				const [submitted, setSubmitted] = createSignal(() => {
					decisionId()
					return false
				})
				return {
					setDecision: setDec,
					justSubmitted: submitted,
					setJustSubmitted: setSubmitted,
					dispose: disposeRoot,
				}
			})

		try {
			assert.equal(justSubmitted(), false)

			// Same decision transitions from pending -> answered and marks submitted
			setDecision({
				id: 'dec-1',
				status: 'answered',
				created_at: '2026-12-17T09:00:00Z',
				changed_at: '2026-12-17T09:05:00Z',
			})
			setJustSubmitted(true)
			flush()
			assert.equal(justSubmitted(), true)

			// Subsequent SSE refresh of the same decision keeps justSubmitted true
			setDecision({
				id: 'dec-1',
				status: 'answered',
				created_at: '2026-12-17T09:00:00Z',
				changed_at: '2026-12-17T09:06:00Z',
			})
			flush()
			assert.equal(justSubmitted(), true)

			// Navigating to another decision resets justSubmitted to false
			setDecision({
				id: 'dec-2',
				status: 'pending',
				created_at: '2026-12-17T08:00:00Z',
			})
			flush()
			assert.equal(justSubmitted(), false)
		} finally {
			dispose()
		}
	})
})
