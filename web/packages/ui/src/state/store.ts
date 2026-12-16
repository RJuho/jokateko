import {
	type Accessor,
	createMemo,
	createRoot,
	createSignal,
	type Setter,
} from 'solid-js'
import * as v from 'valibot'
import {
	BoardStateSchema,
	type Decision,
	DecisionSchema,
	type DecisionStatus,
	GlossaryTermSchema,
	MilestoneSchema,
	type Priority,
	type PriorityConfig,
	type Snapshot,
	type SnapshotConfig,
	StrategySchema,
	type Task,
	type TierConfig,
} from '../schemas/models'
import { getTransport } from '../transport'
import { matchesQuery, normalizeQuery } from '../utils/search'
import { compareTasks, type SortMode } from '../utils/sort'
import { DONE_STATUS } from '../utils/status'
import type { AppMode } from './bootstrap'
import { saveStateToStorage } from './storage'

export type Tab = 'board' | 'strategies' | 'glossary' | 'calendar' | 'decisions'
export type DecisionEntityType =
	| 'task'
	| 'milestone'
	| 'strategy'
	| 'glossary'
	| 'decision'
export type { SortMode }

/** Version shown when the build carries no release version (dev builds). */
export const FALLBACK_VERSION = '0.1.0'

export function displayVersion(build: SnapshotConfig['build']): string {
	const version =
		build?.version && build.version !== 'dev' ? build.version : FALLBACK_VERSION
	return version.startsWith('v') ? version : `v${version}`
}

export interface FilterState {
	searchQuery: string
	selectedTags: string[]
	selectedMilestone: string | null
	selectedPriorities: Priority[]
	selectedStates: string[]
}

export const defaultPriorities: PriorityConfig[] = [
	{ id: 'critical', name: 'Critical', color: '#ef4444' },
	{ id: 'high', name: 'High', color: '#f97316' },
	{ id: 'medium', name: 'Medium', color: '#eab308' },
	{ id: 'low', name: 'Low', color: '#3b82f6' },
]

export const defaultTiers: TierConfig[] = [
	{
		id: '1',
		name: 'Tier 1',
		title: 'Core Architecture & Tech Stack',
		summary:
			'System-wide non-negotiables: tech stack limits, project structure, and absolute constraints.',
		color: '#ef4444',
	},
	{
		id: '2',
		name: 'Tier 2',
		title: 'Domain Logic & Data Flow',
		summary:
			'Rules for API design, database interactions, authentication, and state management.',
		color: '#3b82f6',
	},
	{
		id: '3',
		name: 'Tier 3',
		title: 'Code Conventions & UI Standards',
		summary:
			'Implementation details: naming conventions, testing requirements, UI styling, and accessibility.',
		color: '#10b981',
	},
]

const initialConfig: SnapshotConfig = {
	project: {
		name: 'Jokateko',
		description: '',
	},
	board: {
		columns: [
			{ id: 'backlog', name: 'Backlog', color: '#94a3b8' },
			{ id: 'ready', name: 'Ready', color: '#38bdf8' },
			{ id: 'in_progress', name: 'In Progress', color: '#fbbf24' },
			{ id: 'in_review', name: 'In Review', color: '#c084fc' },
			{ id: DONE_STATUS, name: 'Done', color: '#34d399' },
		],
		editable_states: ['backlog'],
		creatable_states: ['backlog'],
		default_create_state: 'backlog',
	},
	priorities: defaultPriorities,
	tiers: defaultTiers,
	tags: {
		allowed: [],
		enforce_allowed: false,
	},
	build: {
		time: '',
		branch: '',
		commit: '',
		version: '0.1.0',
	},
}

/**
 * Wraps a Solid 2.0 signal with a synchronous `peek()` that reflects queued
 * writes before the microtask flush, without breaking batching or triggering
 * reactive reads.
 */
function createStoreSignal<T>(
	initial: Exclude<T, (...args: never[]) => unknown>,
): readonly [Accessor<T>, Setter<T>, () => T] {
	const [get, rawSet] = createSignal<T>(initial as never)
	let current: T = initial
	const set: Setter<T> = ((value: T | ((prev: T) => T)) => {
		const next = rawSet(value as never)
		current = next
		return next
	}) as Setter<T>
	const peek = (): T => current
	return [get, set, peek] as const
}

// Signals (created inside a module-level root so derived memos have an owner)
const storeState = createRoot(() => {
	const [mode, setMode, peekMode] = createStoreSignal<AppMode>('client')
	const [activeTab, setActiveTab] = createSignal<Tab>('board')
	const [config, setConfig, peekConfig] =
		createStoreSignal<SnapshotConfig>(initialConfig)

	const configuredPriorities = createMemo<PriorityConfig[]>(() => {
		const p = config().priorities
		if (p && p.length > 0) {
			return p
		}
		return defaultPriorities
	})

	const configuredTiers = createMemo<TierConfig[]>(() => {
		const t = config().tiers
		if (t && t.length > 0) {
			return t
		}
		return defaultTiers
	})

	const [tasks, setTasks, peekTasks] = createStoreSignal<Task[]>([])
	const [milestones, setMilestones, peekMilestones] = createStoreSignal<
		Snapshot['milestones']
	>([])
	const [strategies, setStrategies, peekStrategies] = createStoreSignal<
		Snapshot['strategies']
	>([])
	const [glossary, setGlossary, peekGlossary] = createStoreSignal<
		Snapshot['glossary']
	>([])
	const [decisions, setDecisions, peekDecisions] = createStoreSignal<
		Decision[]
	>([])
	const [validationWarnings, setValidationWarnings] = createSignal<string[]>([])
	const [connectionStatus, setConnectionStatus] = createSignal<
		'connected' | 'connecting' | 'disconnected'
	>('connecting')

	const [filters, setFilters] = createSignal<FilterState>({
		searchQuery: '',
		selectedTags: [],
		selectedMilestone: null,
		selectedPriorities: [],
		selectedStates: [],
	})

	const [activeSortMode, setActiveSortMode] = createSignal<SortMode>('default')
	const [columnSortModes, setColumnSortModes] = createSignal<
		Record<string, SortMode>
	>({})

	const [activeTaskDetailId, setActiveTaskDetailId, peekActiveTaskDetailId] =
		createStoreSignal<string | null>(null)
	const [activeTaskEditId, setActiveTaskEditId, peekActiveTaskEditId] =
		createStoreSignal<string | null>(null)
	const [isCreateTaskModalOpen, setIsCreateTaskModalOpen] =
		createSignal<boolean>(false)
	const [isAboutModalOpen, setIsAboutModalOpen] = createSignal<boolean>(false)
	const [aboutModalInitialTab, setAboutModalInitialTab] = createSignal<
		'about' | 'licenses'
	>('about')

	const [createTaskInitialColumnId, setCreateTaskInitialColumnId] =
		createSignal<string | null>(null)
	const [createTaskInitialTargetDate, setCreateTaskInitialTargetDate] =
		createSignal<string | null>(null)
	const [activeColumnDetailId, setActiveColumnDetailId] = createSignal<
		string | null
	>(null)
	const [activeStrategyId, setActiveStrategyId] = createSignal<string | null>(
		null,
	)
	const [activeGlossaryId, setActiveGlossaryId] = createSignal<string | null>(
		null,
	)
	const [activeDecisionId, setActiveDecisionId, peekActiveDecisionId] =
		createStoreSignal<string | null>(null)
	const [calendarViewMode, setCalendarViewMode, peekCalendarViewMode] =
		createStoreSignal<'month' | 'week'>('month')
	const [calendarCurrentDate, setCalendarCurrentDate, peekCalendarCurrentDate] =
		createStoreSignal<Date>(new Date())

	// Derived memos
	const filteredTasks = createMemo(() => {
		const currentTasks = tasks()
		const {
			searchQuery,
			selectedTags,
			selectedMilestone,
			selectedPriorities,
			selectedStates,
		} = filters()

		const normalizedQuery = normalizeQuery(searchQuery)

		return currentTasks.filter((task) => {
			// 1. Text search across title, id, summary, body, and tags
			if (!matchesQuery(task, normalizedQuery)) {
				return false
			}

			// 2. Tag filter
			if (selectedTags.length > 0) {
				const taskTags = task.tags || []
				const hasAllTags = selectedTags.every((t) => taskTags.includes(t))
				if (!hasAllTags) {
					return false
				}
			}

			// 3. Milestone filter
			if (selectedMilestone !== null) {
				if (task.milestone !== selectedMilestone) {
					return false
				}
			}

			// 4. Priority filter
			if (selectedPriorities.length > 0) {
				if (!selectedPriorities.includes(task.priority)) {
					return false
				}
			}

			// 5. State / Status filter
			if (selectedStates.length > 0) {
				if (!selectedStates.includes(task.status)) {
					return false
				}
			}

			return true
		})
	})

	const columnTasks = createMemo(() => {
		const cols = config().board.columns
		const taskList = filteredTasks()
		const colSorts = columnSortModes()
		const globalSort = activeSortMode()
		const map: Record<string, Task[]> = {}

		for (const col of cols) {
			map[col.id] = []
		}

		for (const task of taskList) {
			if (map[task.status]) {
				map[task.status].push(task)
			} else {
				// If status doesn't match a defined column, default to first column or backlog
				const fallbackId = cols[0]?.id || 'backlog'
				if (!map[fallbackId]) {
					map[fallbackId] = []
				}
				map[fallbackId].push(task)
			}
		}

		for (const col of cols) {
			const tasksInCol = map[col.id]
			if (tasksInCol && tasksInCol.length > 1) {
				const sortMode = colSorts[col.id] || globalSort || 'default'
				tasksInCol.sort((a, b) => compareTasks(a, b, col, sortMode))
			}
		}

		return map
	})

	const allTags = createMemo(() => {
		const tagSet = new Set<string>()

		for (const t of tasks()) {
			for (const tag of t.tags || []) {
				tagSet.add(tag)
			}
		}
		for (const m of milestones()) {
			for (const tag of m.tags || []) {
				tagSet.add(tag)
			}
		}
		for (const s of strategies()) {
			for (const tag of s.tags || []) {
				tagSet.add(tag)
			}
		}
		for (const g of glossary()) {
			for (const tag of g.tags || []) {
				tagSet.add(tag)
			}
		}
		for (const d of decisions()) {
			for (const tag of d.tags || []) {
				tagSet.add(tag)
			}
		}

		return Array.from(tagSet).sort()
	})

	const pendingDecisionsCount = createMemo(
		() => decisions().filter((d) => d.status === 'pending').length,
	)

	return {
		mode,
		setMode,
		peekMode,
		activeTab,
		setActiveTab,
		config,
		setConfig,
		peekConfig,
		configuredPriorities,
		configuredTiers,
		tasks,
		setTasks,
		peekTasks,
		milestones,
		setMilestones,
		peekMilestones,
		strategies,
		setStrategies,
		peekStrategies,
		glossary,
		setGlossary,
		peekGlossary,
		decisions,
		setDecisions,
		peekDecisions,
		pendingDecisionsCount,
		validationWarnings,
		setValidationWarnings,
		connectionStatus,
		setConnectionStatus,
		filters,
		setFilters,
		activeSortMode,
		setActiveSortMode,
		columnSortModes,
		setColumnSortModes,
		activeTaskDetailId,
		setActiveTaskDetailId,
		peekActiveTaskDetailId,
		activeTaskEditId,
		setActiveTaskEditId,
		peekActiveTaskEditId,
		isCreateTaskModalOpen,
		setIsCreateTaskModalOpen,
		isAboutModalOpen,
		setIsAboutModalOpen,
		aboutModalInitialTab,
		setAboutModalInitialTab,
		createTaskInitialColumnId,
		setCreateTaskInitialColumnId,
		createTaskInitialTargetDate,
		setCreateTaskInitialTargetDate,
		activeColumnDetailId,
		setActiveColumnDetailId,
		activeStrategyId,
		setActiveStrategyId,
		activeGlossaryId,
		setActiveGlossaryId,
		activeDecisionId,
		setActiveDecisionId,
		peekActiveDecisionId,
		calendarViewMode,
		setCalendarViewMode,
		peekCalendarViewMode,
		calendarCurrentDate,
		setCalendarCurrentDate,
		peekCalendarCurrentDate,
		filteredTasks,
		columnTasks,
		allTags,
	}
})

const {
	peekMode,
	peekConfig,
	peekTasks,
	peekMilestones,
	peekStrategies,
	peekGlossary,
	peekDecisions,
	peekActiveTaskDetailId,
	peekActiveTaskEditId,
	peekActiveDecisionId,
} = storeState

export const {
	mode,
	setMode,
	activeTab,
	setActiveTab,
	config,
	setConfig,
	configuredPriorities,
	configuredTiers,
	tasks,
	setTasks,
	milestones,
	setMilestones,
	strategies,
	setStrategies,
	glossary,
	setGlossary,
	decisions,
	setDecisions,
	pendingDecisionsCount,
	validationWarnings,
	setValidationWarnings,
	connectionStatus,
	setConnectionStatus,
	filters,
	setFilters,
	activeSortMode,
	setActiveSortMode,
	columnSortModes,
	setColumnSortModes,
	activeTaskDetailId,
	setActiveTaskDetailId,
	activeTaskEditId,
	setActiveTaskEditId,
	isCreateTaskModalOpen,
	setIsCreateTaskModalOpen,
	isAboutModalOpen,
	setIsAboutModalOpen,
	aboutModalInitialTab,
	setAboutModalInitialTab,
	createTaskInitialColumnId,
	setCreateTaskInitialColumnId,
	createTaskInitialTargetDate,
	setCreateTaskInitialTargetDate,
	activeColumnDetailId,
	setActiveColumnDetailId,
	activeStrategyId,
	setActiveStrategyId,
	activeGlossaryId,
	setActiveGlossaryId,
	activeDecisionId,
	setActiveDecisionId,
	calendarViewMode,
	setCalendarViewMode,
	peekCalendarViewMode,
	calendarCurrentDate,
	setCalendarCurrentDate,
	peekCalendarCurrentDate,
	filteredTasks,
	columnTasks,
	allTags,
} = storeState

export function setSortMode(m: SortMode): void {
	setActiveSortMode(m)
}

export function setColumnSortMode(columnId: string, m: SortMode): void {
	setColumnSortModes((prev) => ({
		...prev,
		[columnId]: m,
	}))
}

export function getColumnSortMode(columnId: string): SortMode {
	return columnSortModes()[columnId] || activeSortMode() || 'default'
}

export function openAboutModal(tab: 'about' | 'licenses' = 'about'): void {
	setAboutModalInitialTab(tab)
	setIsAboutModalOpen(true)
}

// Actions
export function getCurrentSnapshot(): Snapshot {
	return {
		config: peekConfig(),
		tasks: peekTasks(),
		milestones: peekMilestones(),
		strategies: peekStrategies(),
		glossary: peekGlossary(),
		decisions: peekDecisions(),
	}
}

/**
 * Saves state to localStorage. Only client mode boots from localStorage;
 * live mode is server-backed and static mode is a read-only snapshot.
 */
export function persistCurrentState(): void {
	if (peekMode() !== 'client') {
		return
	}
	try {
		saveStateToStorage(getCurrentSnapshot())
	} catch (err) {
		console.warn('Failed to persist current state:', err)
	}
}

export function initFromSnapshot(
	snapshot: Snapshot,
	warnings: string[] = [],
	targetMode: AppMode = 'static',
): void {
	setMode(targetMode)
	setConfig(snapshot.config)
	setTasks(snapshot.tasks)
	setMilestones(snapshot.milestones)
	setStrategies(snapshot.strategies)
	setGlossary(snapshot.glossary)
	setDecisions(sortDecisionsById(snapshot.decisions ?? []))
	setValidationWarnings(warnings)
	setConnectionStatus('connected')
}

export function upsertTask(task: Task): void {
	setTasks((prev) => {
		const idx = prev.findIndex((t) => t.id === task.id)
		if (idx >= 0) {
			const updated = [...prev]
			updated[idx] = task
			return updated
		}
		return [...prev, task]
	})
	persistCurrentState()
}

export function removeTask(taskId: string): void {
	setTasks((prev) => prev.filter((t) => t.id !== taskId))
	if (peekActiveTaskDetailId() === taskId) {
		setActiveTaskDetailId(null)
	}
	if (peekActiveTaskEditId() === taskId) {
		setActiveTaskEditId(null)
	}
	persistCurrentState()
}

export function upsertMilestone(
	milestone: Snapshot['milestones'][number],
): void {
	setMilestones((prev) => {
		const idx = prev.findIndex((m) => m.id === milestone.id)
		if (idx >= 0) {
			const updated = [...prev]
			updated[idx] = milestone
			return updated
		}
		return [...prev, milestone]
	})
	persistCurrentState()
}

export function removeMilestone(id: string): void {
	setMilestones((prev) => prev.filter((m) => m.id !== id))
	persistCurrentState()
}

export function upsertStrategy(strategy: Snapshot['strategies'][number]): void {
	setStrategies((prev) => {
		const idx = prev.findIndex((s) => s.id === strategy.id)
		if (idx >= 0) {
			const updated = [...prev]
			updated[idx] = strategy
			return updated
		}
		return [...prev, strategy]
	})
	persistCurrentState()
}

export function removeStrategy(id: string): void {
	setStrategies((prev) => prev.filter((s) => s.id !== id))
	persistCurrentState()
}

export function upsertGlossaryTerm(term: Snapshot['glossary'][number]): void {
	setGlossary((prev) => {
		const idx = prev.findIndex((g) => g.id === term.id)
		if (idx >= 0) {
			const updated = [...prev]
			updated[idx] = term
			return updated
		}
		return [...prev, term]
	})
	persistCurrentState()
}

export function removeGlossaryTerm(id: string): void {
	setGlossary((prev) => prev.filter((g) => g.id !== id))
	persistCurrentState()
}

function sortDecisionsById(items: Decision[]): Decision[] {
	return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function upsertDecision(decision: Decision): void {
	setDecisions((prev) => {
		const idx = prev.findIndex((d) => d.id === decision.id)
		if (idx >= 0) {
			const updated = [...prev]
			updated[idx] = decision
			return sortDecisionsById(updated)
		}
		return sortDecisionsById([...prev, decision])
	})
}

export function removeDecision(id: string): void {
	setDecisions((prev) =>
		prev
			.filter((d) => d.id !== id)
			.map((d) =>
				d.linked_by_decisions?.includes(id)
					? {
							...d,
							linked_by_decisions: d.linked_by_decisions.filter(
								(refId) => refId !== id,
							),
						}
					: d,
			),
	)
	if (peekActiveDecisionId() === id) {
		setActiveDecisionId(null)
	}
}

/**
 * Reactively derives the deduplicated, sorted list of decision IDs that
 * reference `decision`, combining live `decisions()` forward links with any
 * server-populated `linked_by_decisions` IDs not yet present in the store.
 */
export function referencedByDecisionIds(decision: Decision): string[] {
	const all = decisions()
	const loaded = new Map<string, Decision>()
	const ids = new Set<string>()

	for (const d of all) {
		loaded.set(d.id, d)
		if (d.id !== decision.id && d.decisions?.includes(decision.id)) {
			ids.add(d.id)
		}
	}

	for (const refId of decision.linked_by_decisions ?? []) {
		if (refId === decision.id) continue
		// If the referencing decision is loaded in the store, trust its live
		// `decisions` array so SSE unlinks update immediately.
		if (!loaded.has(refId)) {
			ids.add(refId)
		}
	}

	return Array.from(ids).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

export function decisionsLinkedTo(
	type: DecisionEntityType,
	id: string,
): Decision[] {
	const all = decisions()
	if (type === 'task') {
		return all.filter((d) => d.tasks?.includes(id) ?? false)
	}
	if (type === 'milestone') {
		return all.filter((d) => d.milestones?.includes(id) ?? false)
	}
	if (type === 'strategy') {
		return all.filter((d) => d.strategies?.includes(id) ?? false)
	}
	if (type === 'glossary') {
		return all.filter((d) => d.glossary?.includes(id) ?? false)
	}
	const self = all.find((d) => d.id === id)
	return all.filter(
		(d) =>
			d.id !== id
			&& ((d.decisions?.includes(id) ?? false)
				|| (d.linked_by_decisions?.includes(id) ?? false)
				|| (self?.decisions?.includes(d.id) ?? false)
				|| (self?.linked_by_decisions?.includes(d.id) ?? false)),
	)
}

export function setSearchQuery(q: string): void {
	setFilters((prev) => ({ ...prev, searchQuery: q }))
}

export function toggleTagFilter(tag: string): void {
	setFilters((prev) => {
		const next = prev.selectedTags.includes(tag)
			? prev.selectedTags.filter((t) => t !== tag)
			: [...prev.selectedTags, tag]
		return { ...prev, selectedTags: next }
	})
}

export function togglePriorityFilter(p: Priority): void {
	setFilters((prev) => {
		const next = prev.selectedPriorities.includes(p)
			? prev.selectedPriorities.filter((item) => item !== p)
			: [...prev.selectedPriorities, p]
		return { ...prev, selectedPriorities: next }
	})
}

export function toggleStateFilter(status: string): void {
	setFilters((prev) => {
		const next = prev.selectedStates.includes(status)
			? prev.selectedStates.filter((s) => s !== status)
			: [...prev.selectedStates, status]
		return { ...prev, selectedStates: next }
	})
}

export function setMilestoneFilter(m: string | null): void {
	setFilters((prev) =>
		prev.selectedMilestone === m ? prev : { ...prev, selectedMilestone: m },
	)
}

export function resetFilters(): void {
	setFilters({
		searchQuery: '',
		selectedTags: [],
		selectedMilestone: null,
		selectedPriorities: [],
		selectedStates: [],
	})
	setColumnSortModes({})
	setActiveSortMode('default')
}

// REST Fetch for Live Mode
export async function fetchLiveBoard(): Promise<boolean> {
	try {
		const res = await getTransport().request('GET', '/api/board')
		if (!res.ok) {
			throw new Error(`HTTP ${res.status}`)
		}
		const parsed = v.safeParse(BoardStateSchema, res.data)
		if (parsed.success) {
			setConfig((prev) => ({
				...prev,
				project: {
					...prev.project,
					name: parsed.output.project_name,
					locale: parsed.output.locale,
				},
				translations: parsed.output.translations,
				board: {
					columns: parsed.output.columns.map((c) => ({
						id: c.id,
						name: c.name,
						color: c.color,
						handled_by: c.handled_by,
						instructions: c.instructions,
					})),
					editable_states: parsed.output.editable_states || ['backlog'],
					creatable_states: parsed.output.creatable_states || ['backlog'],
					default_create_state: parsed.output.default_create_state || 'backlog',
				},
				mcp: {
					instructions:
						parsed.output.mcp_instructions || prev.mcp?.instructions || '',
				},
			}))

			// Gather all tasks from columns
			const allBoardTasks: Task[] = []
			for (const col of parsed.output.columns) {
				allBoardTasks.push(...col.tasks)
			}
			setTasks(allBoardTasks)
			return true
		}
		return false
	} catch (err) {
		console.warn('Failed to fetch live board state:', err)
		return false
	}
}

// Milestones are fetched on their own after task changes, because their
// progress and target timeframe are derived from tasks on the server.
export async function fetchLiveMilestones(): Promise<void> {
	try {
		const msRes = await getTransport().request('GET', '/api/milestones')
		if (msRes.ok) {
			const parsed = v.safeParse(v.array(MilestoneSchema), msRes.data)
			if (parsed.success) {
				setMilestones(parsed.output)
			}
		}
	} catch (err) {
		console.warn('Failed to fetch live milestones:', err)
	}
}

export async function fetchLiveDecisions(): Promise<void> {
	try {
		const decRes = await getTransport().request('GET', '/api/decisions')
		if (decRes.ok) {
			const parsed = v.safeParse(v.array(DecisionSchema), decRes.data)
			if (parsed.success) {
				setDecisions(sortDecisionsById(parsed.output))
			}
		}
	} catch (err) {
		console.warn('Failed to fetch live decisions:', err)
	}
}

export async function answerDecision(
	id: string,
	input: {
		selected_options?: string[]
		answer?: string
		answered_by?: string
	},
): Promise<Decision> {
	const res = await getTransport().request<Decision & { error?: string }>(
		'POST',
		`/api/decisions/${encodeURIComponent(id)}/answer`,
		input,
	)
	if (!res.ok) {
		throw new Error(res.data?.error || `HTTP ${res.status}`)
	}
	const parsed = v.safeParse(DecisionSchema, res.data)
	if (!parsed.success) {
		throw new Error('Invalid decision response from server')
	}
	upsertDecision(parsed.output)
	return parsed.output
}

export async function updateDecisionStatus(
	id: string,
	input: { status: DecisionStatus; note?: string },
): Promise<Decision> {
	const res = await getTransport().request<Decision & { error?: string }>(
		'PUT',
		`/api/decisions/${encodeURIComponent(id)}/status`,
		input,
	)
	if (!res.ok) {
		throw new Error(res.data?.error || `HTTP ${res.status}`)
	}
	const parsed = v.safeParse(DecisionSchema, res.data)
	if (!parsed.success) {
		throw new Error('Invalid decision response from server')
	}
	upsertDecision(parsed.output)
	return parsed.output
}

export async function fetchLiveEntities(): Promise<void> {
	try {
		const transport = getTransport()
		const [, , stratRes, glossRes] = await Promise.all([
			fetchLiveMilestones(),
			fetchLiveDecisions(),
			transport.request('GET', '/api/strategies'),
			transport.request('GET', '/api/glossary'),
		])

		if (stratRes.ok) {
			const parsed = v.safeParse(v.array(StrategySchema), stratRes.data)
			if (parsed.success) {
				setStrategies(parsed.output)
			}
		}

		if (glossRes.ok) {
			const parsed = v.safeParse(v.array(GlossaryTermSchema), glossRes.data)
			if (parsed.success) {
				setGlossary(parsed.output)
			}
		}
	} catch (err) {
		console.warn('Failed to fetch live entities:', err)
	}
}
