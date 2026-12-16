import { createEffect, createRoot, runWithOwner } from 'solid-js'
import {
	activeDecisionId,
	activeGlossaryId,
	activeStrategyId,
	activeTab,
	activeTaskDetailId,
	calendarCurrentDate,
	calendarViewMode,
	config,
	decisions,
	filters,
	glossary,
	milestones,
	peekCalendarCurrentDate,
	peekCalendarViewMode,
	setActiveDecisionId,
	setActiveGlossaryId,
	setActiveStrategyId,
	setActiveTab,
	setActiveTaskDetailId,
	setCalendarCurrentDate,
	setCalendarViewMode,
	setMilestoneFilter,
	strategies,
	type Tab,
	tasks,
} from './state/store'

import {
	formatYearMonth,
	formatYearWeek,
	getDateFromISOWeek,
	parseYearMonth,
	parseYearWeek,
} from './utils/date'

/**
 * Route state representation.
 */
export interface RouteState {
	tab: Tab
	milestoneId: string | null
	taskId: string | null
	strategyId: string | null
	glossaryId: string | null
	decisionId: string | null
	calendarPeriod: string | null
}

/**
 * Parse the current window hash into route parameters.
 * Supports:
 * - #board -> { tab: 'board', ... }
 * - #calendar -> { tab: 'calendar', calendarPeriod: null, ... }
 * - #calendar/2026-09 -> { tab: 'calendar', calendarPeriod: '2026-09', ... }
 * - #calendar/2026-W36 -> { tab: 'calendar', calendarPeriod: '2026-W36', ... }
 * - #calendar/2026-09/task/<id> -> { tab: 'calendar', calendarPeriod: '2026-09', taskId: '<id>', ... }
 * - #calendar/task/<id> -> { tab: 'calendar', calendarPeriod: null, taskId: '<id>', ... }
 * - #calendar/2026-09/milestone/<id> -> { tab: 'calendar', calendarPeriod: '2026-09', milestoneId: '<id>', ... }
 * - #strategies -> { tab: 'strategies', ... }
 * - #strategy/<id> -> { tab: 'strategies', strategyId: '<id>', ... }
 * - #glossary -> { tab: 'glossary', ... }
 * - #glossary/<id> -> { tab: 'glossary', glossaryId: '<id>', ... }
 * - #decisions -> { tab: 'decisions', ... }
 * - #decision/<id> -> { tab: 'decisions', decisionId: '<id>', ... }
 * - #milestone/<id> -> { tab: 'board', milestoneId: '<id>', ... }
 * - #task/<id> -> { tab: 'board', taskId: '<id>', ... }
 */
export function parseHash(hash: string): RouteState {
	const raw = hash.replace(/^#\/?/, '').trim()

	if (raw.startsWith('calendar')) {
		const remainder = raw.slice(8).replace(/^\/+/, '').trim()
		if (!remainder) {
			return {
				tab: 'calendar',
				milestoneId: null,
				taskId: null,
				strategyId: null,
				glossaryId: null,
				decisionId: null,
				calendarPeriod: null,
			}
		}

		const segments = remainder
			.split('/')
			.map((s) => s.trim())
			.filter(Boolean)
		let period: string | null = null
		let taskId: string | null = null
		let milestoneId: string | null = null

		for (let i = 0; i < segments.length; i++) {
			const seg = segments[i]
			if (seg === 'task' && i + 1 < segments.length) {
				taskId = segments[i + 1]
				i++
			} else if (seg === 'milestone' && i + 1 < segments.length) {
				milestoneId = segments[i + 1]
				i++
			} else if (/^\d{4}-\d{2}$/.test(seg) || /^\d{4}-W\d{1,2}$/i.test(seg)) {
				period = seg
			}
		}

		return {
			tab: 'calendar',
			milestoneId,
			taskId,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: period,
		}
	}

	if (raw.startsWith('task/')) {
		const taskId = raw.slice(5).trim()
		return {
			tab: 'board',
			milestoneId: null,
			taskId: taskId || null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	if (raw.startsWith('milestone/')) {
		const milestoneId = raw.slice(10).trim()
		return {
			tab: 'board',
			milestoneId: milestoneId || null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	if (raw.startsWith('strategy/')) {
		const strategyId = raw.slice(9).trim()
		return {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: strategyId || null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	if (raw.startsWith('glossary/')) {
		const glossaryId = raw.slice(9).trim()
		return {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: glossaryId || null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	if (raw.startsWith('decision/')) {
		const decisionId = raw.slice(9).trim()
		return {
			tab: 'decisions',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: decisionId || null,
			calendarPeriod: null,
		}
	}

	if (raw === 'strategies') {
		return {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	if (raw === 'glossary') {
		return {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	if (raw === 'decisions') {
		return {
			tab: 'decisions',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		}
	}

	// Default to board
	return {
		tab: 'board',
		milestoneId: null,
		taskId: null,
		strategyId: null,
		glossaryId: null,
		decisionId: null,
		calendarPeriod: null,
	}
}

function computeDocumentTitle(): string {
	const projectName = config().project?.name || 'Jokateko'
	const taskId = activeTaskDetailId()

	if (taskId) {
		const task = tasks().find((t) => t.id === taskId)
		if (task?.title) {
			return `${task.title} · ${projectName}`
		}
		return `${taskId} · ${projectName}`
	}

	const milestoneId = filters().selectedMilestone
	if (milestoneId) {
		const m = milestones().find((item) => item.id === milestoneId)
		if (m?.title) {
			return `${m.title} · ${projectName}`
		}
		return `${milestoneId} · ${projectName}`
	}

	const tab = activeTab()
	if (tab === 'strategies') {
		const stratId = activeStrategyId()
		if (stratId) {
			const s = strategies().find((item) => item.id === stratId)
			if (s?.title) {
				return `${s.title} · ${projectName}`
			}
			return `${stratId} · ${projectName}`
		}
		return `Strategies · ${projectName}`
	}

	if (tab === 'glossary') {
		const glossId = activeGlossaryId()
		if (glossId) {
			const term = glossary().find((item) => item.id === glossId)
			if (term?.title) {
				return `${term.title} · ${projectName}`
			}
			return `${glossId} · ${projectName}`
		}
		return `Glossary · ${projectName}`
	}

	if (tab === 'decisions') {
		const decId = activeDecisionId()
		if (decId) {
			const dec = decisions().find((item) => item.id === decId)
			if (dec?.title) {
				return `${dec.title} · ${projectName}`
			}
			return `${decId} · ${projectName}`
		}
		return `Decisions · ${projectName}`
	}

	if (tab === 'calendar') {
		const period =
			calendarViewMode() === 'week'
				? formatYearWeek(calendarCurrentDate())
				: formatYearMonth(calendarCurrentDate())
		return `Calendar (${period}) · ${projectName}`
	}

	return `Board · ${projectName}`
}

/**
 * Updates document.title to reflect current view, task, or milestone.
 */
export function updateDocumentTitle(): void {
	if (typeof document === 'undefined') {
		return
	}
	document.title = computeDocumentTitle()
}

/**
 * Synchronize application state from the current window.location.hash.
 */
export function syncFromHash(): void {
	if (typeof window === 'undefined') {
		return
	}

	const currentHash = window.location.hash
	const route = parseHash(currentHash)

	// Apply tab
	setActiveTab(route.tab)

	// Apply calendar period & view mode
	if (route.tab === 'calendar' && route.calendarPeriod) {
		const parsedMonth = parseYearMonth(route.calendarPeriod)
		if (parsedMonth) {
			setCalendarViewMode('month')
			setCalendarCurrentDate(new Date(parsedMonth.year, parsedMonth.month, 1))
		} else {
			const parsedWeek = parseYearWeek(route.calendarPeriod)
			if (parsedWeek) {
				setCalendarViewMode('week')
				setCalendarCurrentDate(
					getDateFromISOWeek(parsedWeek.year, parsedWeek.week),
				)
			}
		}
	}

	// Apply milestone filter (affects board & calendar)
	if (route.milestoneId !== null) {
		setMilestoneFilter(route.milestoneId)
	} else if (!route.taskId) {
		setMilestoneFilter(null)
	}

	// Apply task modal
	setActiveTaskDetailId(route.taskId)

	// Apply active strategy
	setActiveStrategyId(route.strategyId || null)

	// Apply active glossary
	setActiveGlossaryId(route.glossaryId || null)

	// Apply active decision
	setActiveDecisionId(route.decisionId || null)
}

/**
 * Navigate to calendar with optional period, taskId, and milestoneId.
 */
export function navigateToCalendar(options?: {
	period?: string | null
	taskId?: string | null
	milestoneId?: string | null
	replace?: boolean
}): void {
	const period =
		options?.period !== undefined
			? options.period
			: peekCalendarViewMode() === 'week'
				? formatYearWeek(peekCalendarCurrentDate())
				: formatYearMonth(peekCalendarCurrentDate())

	const parts: string[] = ['calendar']
	if (period) {
		parts.push(period)
	}
	if (options?.milestoneId) {
		parts.push('milestone', options.milestoneId)
	}
	if (options?.taskId) {
		parts.push('task', options.taskId)
	}
	navigateTo(parts.join('/'), options?.replace ?? false)
}

/**
 * Navigate to a specific route and push to browser history.
 * @param path e.g. 'board', 'strategies', 'glossary', 'task/123', 'milestone/m1', 'strategy/strat-01', 'glossary/term-01'
 */
export function navigateTo(path: string, replace = false): void {
	if (typeof window === 'undefined') {
		return
	}

	const clean = path.replace(/^#\/?/, '').trim()
	const targetHash = `#${clean}`

	if (window.location.hash !== targetHash) {
		if (replace) {
			window.history.replaceState(null, '', targetHash)
		} else {
			window.history.pushState(null, '', targetHash)
		}
	}

	syncFromHash()
}

/**
 * Initialize router event listeners.
 */
export function initRouter(): () => void {
	if (typeof window === 'undefined') {
		return () => {}
	}

	// Initial sync from current URL
	syncFromHash()

	// Keep document.title in sync with every signal it reads (route, entities, config)
	let disposeRoot: (() => void) | undefined
	runWithOwner(null, () => {
		createRoot((dispose) => {
			disposeRoot = dispose
			createEffect(computeDocumentTitle, (title) => {
				if (typeof document !== 'undefined') {
					document.title = title
				}
			})
		})
	})

	const handleLocationChange = () => {
		syncFromHash()
	}

	window.addEventListener('popstate', handleLocationChange)
	window.addEventListener('hashchange', handleLocationChange)

	return () => {
		disposeRoot?.()
		window.removeEventListener('popstate', handleLocationChange)
		window.removeEventListener('hashchange', handleLocationChange)
	}
}
