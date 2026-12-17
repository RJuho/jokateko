import type { Decision, DecisionStatus } from '../schemas/models'

const DECISION_STATUS_ORDER: Record<DecisionStatus, number> = {
	pending: 0,
	answered: 1,
	resolved: 2,
	dismissed: 3,
}

export type SortableDecision = Pick<
	Decision,
	'id' | 'status' | 'changed_at' | 'created_at'
>

/**
 * Sorts decisions by workflow status (pending -> answered -> resolved -> dismissed),
 * then most recently changed/created first, with ID ascending as deterministic tie-breaker.
 */
export function compareDecisionsForList(
	a: SortableDecision,
	b: SortableDecision,
): number {
	const statusDiff =
		DECISION_STATUS_ORDER[a.status] - DECISION_STATUS_ORDER[b.status]
	if (statusDiff !== 0) return statusDiff
	const aTime = a.changed_at || a.created_at || ''
	const bTime = b.changed_at || b.created_at || ''
	if (aTime !== bTime) {
		return aTime > bTime ? -1 : 1
	}
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Returns remaining pending decisions excluding `currentId`, sorted identically to DecisionsView.
 */
export function getNextWaitingDecisions<T extends SortableDecision>(
	all: readonly T[],
	currentId: string,
): T[] {
	return all
		.filter((d) => d.status === 'pending' && d.id !== currentId)
		.sort(compareDecisionsForList)
}
