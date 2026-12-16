import * as v from 'valibot'
import {
	DecisionSchema,
	GlossaryTermSchema,
	MilestoneSchema,
	StrategySchema,
	TaskSchema,
} from '../schemas/models'
import { createHttpTransport, getTransport } from '../transport'
import {
	fetchLiveBoard,
	fetchLiveDecisions,
	fetchLiveEntities,
	fetchLiveMilestones,
	removeDecision,
	removeGlossaryTerm,
	removeMilestone,
	removeStrategy,
	removeTask,
	setConnectionStatus,
	upsertDecision,
	upsertGlossaryTerm,
	upsertMilestone,
	upsertStrategy,
	upsertTask,
} from './store'

const EntityIdSchema = v.object({
	id: v.string(),
})

const DEFAULT_SSE_ENDPOINT = '/api/events'

let unsubscribe: (() => void) | null = null
let milestoneRefreshTimer: ReturnType<typeof setTimeout> | null = null

// Coalesces task events into one milestone refetch: milestone progress and
// target timeframe are derived from tasks on the server, and task events carry
// only the task.
const MILESTONE_REFRESH_DELAY_MS = 100

export function startSSE(endpoint?: string): void {
	if (unsubscribe) {
		return
	}

	setConnectionStatus('connecting')

	const transport =
		endpoint && endpoint !== DEFAULT_SSE_ENDPOINT
			? createHttpTransport('', { eventsPath: endpoint })
			: getTransport()

	unsubscribe = transport.subscribe(
		(type, payload) => {
			handleTransportEvent(type, payload)
		},
		(connected) => {
			setConnectionStatus(connected ? 'connected' : 'disconnected')
		},
		() => {
			// Re-sync on every open, including the first: the server registers the
			// subscriber before the stream opens, so this snapshot plus the events
			// that follow cover changes made before connecting or while disconnected.
			fetchLiveBoard()
			fetchLiveEntities()
		},
	)
}

export function stopSSE(): void {
	if (milestoneRefreshTimer) {
		clearTimeout(milestoneRefreshTimer)
		milestoneRefreshTimer = null
	}
	if (unsubscribe) {
		const stop = unsubscribe
		unsubscribe = null
		stop()
	}
	setConnectionStatus('disconnected')
}

function scheduleMilestoneRefresh(): void {
	if (milestoneRefreshTimer) {
		return
	}
	milestoneRefreshTimer = setTimeout(() => {
		milestoneRefreshTimer = null
		fetchLiveMilestones()
	}, MILESTONE_REFRESH_DELAY_MS)
}

function handleTransportEvent(type: string, payload: unknown): void {
	switch (type) {
		case 'task.created':
		case 'task.updated':
			handleTaskPayload(payload)
			break
		case 'task.deleted': {
			scheduleMilestoneRefresh()
			const res = v.safeParse(EntityIdSchema, payload)
			if (res.success) {
				removeTask(res.output.id)
			} else {
				fetchLiveBoard()
			}
			break
		}
		case 'milestone.created':
		case 'milestone.updated':
			handleMilestonePayload(payload)
			break
		case 'milestone.deleted': {
			const res = v.safeParse(EntityIdSchema, payload)
			if (res.success) {
				removeMilestone(res.output.id)
			} else {
				fetchLiveEntities()
			}
			break
		}
		case 'strategy.created':
		case 'strategy.updated':
			handleStrategyPayload(payload)
			break
		case 'strategy.deleted': {
			const res = v.safeParse(EntityIdSchema, payload)
			if (res.success) {
				removeStrategy(res.output.id)
			} else {
				fetchLiveEntities()
			}
			break
		}
		case 'glossary.created':
		case 'glossary.updated':
			handleGlossaryPayload(payload)
			break
		case 'glossary.deleted': {
			const res = v.safeParse(EntityIdSchema, payload)
			if (res.success) {
				removeGlossaryTerm(res.output.id)
			} else {
				fetchLiveEntities()
			}
			break
		}
		case 'decision.created':
		case 'decision.updated':
			handleDecisionPayload(payload)
			break
		case 'decision.deleted': {
			const res = v.safeParse(EntityIdSchema, payload)
			if (res.success) {
				removeDecision(res.output.id)
			} else {
				fetchLiveDecisions()
			}
			break
		}
	}
}

function handleTaskPayload(payload: unknown): void {
	scheduleMilestoneRefresh()
	const res = v.safeParse(TaskSchema, payload)
	if (res.success) {
		upsertTask(res.output)
	} else {
		fetchLiveBoard()
	}
}

function handleMilestonePayload(payload: unknown): void {
	const res = v.safeParse(MilestoneSchema, payload)
	if (res.success) {
		upsertMilestone(res.output)
	} else {
		fetchLiveEntities()
	}
}

function handleStrategyPayload(payload: unknown): void {
	const res = v.safeParse(StrategySchema, payload)
	if (res.success) {
		upsertStrategy(res.output)
	} else {
		fetchLiveEntities()
	}
}

function handleGlossaryPayload(payload: unknown): void {
	const res = v.safeParse(GlossaryTermSchema, payload)
	if (res.success) {
		upsertGlossaryTerm(res.output)
	} else {
		fetchLiveEntities()
	}
}

function handleDecisionPayload(payload: unknown): void {
	const res = v.safeParse(DecisionSchema, payload)
	if (res.success) {
		upsertDecision(res.output)
	} else {
		fetchLiveDecisions()
	}
}
