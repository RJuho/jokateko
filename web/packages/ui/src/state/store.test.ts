import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { flush } from 'solid-js'
import {
	type JokatekoTransport,
	resetTransport,
	setTransport,
} from '../transport'
import {
	activeDecisionId,
	activeSortMode,
	allTags,
	answerDecision,
	columnSortModes,
	columnTasks,
	config,
	configuredPriorities,
	configuredTiers,
	decisions,
	decisionsLinkedTo,
	filteredTasks,
	getColumnSortMode,
	initFromSnapshot,
	mode,
	pendingDecisionsCount,
	referencedByDecisionIds,
	removeDecision,
	removeTask,
	resetFilters,
	setActiveDecisionId,
	setColumnSortMode,
	setConfig,
	setDecisions,
	setMilestoneFilter,
	setSearchQuery,
	setSortMode,
	setTasks,
	tasks,
	togglePriorityFilter,
	toggleStateFilter,
	toggleTagFilter,
	updateDecisionStatus,
	upsertDecision,
	upsertTask,
} from './store'

describe('Solid 2.0 State Store', () => {
	it('initializes cleanly from snapshot', () => {
		initFromSnapshot({
			config: {
				project: { name: 'Snapshot Board', description: '' },
				board: {
					columns: [
						{ id: 'col1', name: 'Col 1', color: '#111' },
						{ id: 'col2', name: 'Col 2', color: '#222' },
					],
				},
			},
			tasks: [
				{
					id: 't-1',
					title: 'First Task',
					status: 'col1',
					priority: 'high',
					tags: ['frontend', 'ui'],
					summary: 'Test summary',
					dependencies: [],
					body: '',
					total_criteria: 0,
					completed_criteria: 0,
				},
			],
			milestones: [],
			strategies: [],
			glossary: [],
			decisions: [
				{
					id: '261216-snap-b',
					title: 'Snapshot Decision B',
					status: 'answered',
					priority: 'medium',
					summary: 'Second static decision',
					selection_mode: 'single',
					tasks: ['t-1'],
					tags: ['ui'],
				},
				{
					id: '261216-snap-a',
					title: 'Snapshot Decision A',
					status: 'pending',
					priority: 'high',
					summary: 'First static decision',
					selection_mode: 'single',
					tasks: ['t-1'],
					tags: ['frontend'],
				},
			],
		})
		flush()

		assert.equal(mode(), 'static')
		assert.equal(config().project.name, 'Snapshot Board')
		assert.equal(tasks().length, 1)
		assert.equal(tasks()[0].title, 'First Task')
		assert.deepEqual(
			decisions().map((d) => d.id),
			['261216-snap-a', '261216-snap-b'],
		)
		assert.equal(pendingDecisionsCount(), 1)
		assert.equal(decisionsLinkedTo('task', 't-1').length, 2)
		setDecisions([])
		flush()
	})

	it('upserts and removes tasks reactively', () => {
		upsertTask({
			id: 't-2',
			title: 'Second Task',
			status: 'col2',
			priority: 'medium',
			tags: ['backend'],
			summary: 'Backend task',
			dependencies: [],
			body: '',
			total_criteria: 0,
			completed_criteria: 0,
		})
		flush()

		assert.equal(tasks().length, 2)
		assert.equal(tasks().find((t) => t.id === 't-2')?.title, 'Second Task')

		// Update existing
		upsertTask({
			id: 't-2',
			title: 'Second Task Updated',
			status: 'col2',
			priority: 'critical',
			tags: ['backend', 'urgent'],
			summary: 'Backend task updated',
			dependencies: [],
			body: '',
			total_criteria: 0,
			completed_criteria: 0,
		})
		flush()

		assert.equal(tasks().length, 2)
		assert.equal(
			tasks().find((t) => t.id === 't-2')?.title,
			'Second Task Updated',
		)
		assert.equal(tasks().find((t) => t.id === 't-2')?.priority, 'critical')

		// Remove task
		removeTask('t-2')
		flush()
		assert.equal(tasks().length, 1)
		assert.equal(
			tasks().find((t) => t.id === 't-2'),
			undefined,
		)
	})

	it('filters tasks by search query, tags, priority, and milestone', () => {
		resetFilters()
		setTasks([
			{
				id: 't-alpha',
				title: 'Alpha Login',
				status: 'col1',
				priority: 'high',
				tags: ['auth', 'security'],
				milestone: 'm1',
				summary: 'User auth',
				dependencies: [],
				body: 'OAuth2 and session cookies specification',
				total_criteria: 0,
				completed_criteria: 0,
			},
			{
				id: 't-beta',
				title: 'Beta Dashboard',
				status: 'col1',
				priority: 'low',
				tags: ['ui'],
				milestone: 'm2',
				summary: 'Admin dashboard',
				dependencies: [],
				body: 'Solid.js and TypeScript components',
				total_criteria: 0,
				completed_criteria: 0,
			},
		])
		flush()

		// 1. Search Query across title, body, and tags
		setSearchQuery('login')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, 't-alpha')

		setSearchQuery('cookies')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, 't-alpha')

		setSearchQuery('security')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, 't-alpha')

		resetFilters()
		flush()

		// 2. Tag Filter
		toggleTagFilter('ui')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, 't-beta')

		resetFilters()
		flush()

		// 3. Priority Filter
		togglePriorityFilter('high')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, 't-alpha')

		resetFilters()
		flush()

		// 4. Milestone Filter
		setMilestoneFilter('m2')
		flush()
		assert.equal(filteredTasks().length, 1)
		assert.equal(filteredTasks()[0].id, 't-beta')

		resetFilters()
		flush()

		// 5. State Filter
		toggleStateFilter('col1')
		flush()
		assert.equal(filteredTasks().length, 2)
		toggleStateFilter('non_existent')
		flush()
		assert.equal(filteredTasks().length, 2)
		resetFilters()
		toggleStateFilter('non_existent')
		flush()
		assert.equal(filteredTasks().length, 0)

		resetFilters()
		flush()
		assert.equal(filteredTasks().length, 2)
	})

	it('computes columnTasks groupings correctly', () => {
		resetFilters()
		setConfig((prev) => ({
			...prev,
			board: {
				columns: [
					{ id: 'col1', name: 'Col 1', color: '#111' },
					{ id: 'col2', name: 'Col 2', color: '#222' },
				],
			},
		}))

		setTasks([
			{
				id: 't1',
				title: 'Task 1',
				status: 'col1',
				priority: 'medium',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
			},
			{
				id: 't2',
				title: 'Task 2',
				status: 'col2',
				priority: 'medium',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
			},
		])
		flush()

		const grouped = columnTasks()
		assert.equal(grouped.col1.length, 1)
		assert.equal(grouped.col2.length, 1)
		assert.equal(grouped.col1[0].id, 't1')
		assert.equal(grouped.col2[0].id, 't2')
	})

	it('computes unique sorted allTags list', () => {
		setTasks([
			{
				id: 't1',
				title: 'T1',
				status: 'col1',
				priority: 'low',
				tags: ['zebra', 'apple'],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
			},
			{
				id: 't2',
				title: 'T2',
				status: 'col1',
				priority: 'low',
				tags: ['banana', 'apple'],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
			},
		])
		flush()

		assert.deepEqual(allTags(), ['apple', 'banana', 'zebra'])
	})

	it('computes configuredPriorities from config or falls back to default', () => {
		setConfig((prev) => ({
			...prev,
			priorities: undefined,
		}))
		flush()
		assert.deepEqual(
			configuredPriorities().map((p) => p.id),
			['critical', 'high', 'medium', 'low'],
		)

		setConfig((prev) => ({
			...prev,
			priorities: [
				{ id: 'p0', name: 'P0 - Blocker', color: '#ff0000' },
				{ id: 'p1', name: 'P1 - High', color: '#ff8800' },
			],
		}))
		flush()
		assert.deepEqual(configuredPriorities(), [
			{ id: 'p0', name: 'P0 - Blocker', color: '#ff0000' },
			{ id: 'p1', name: 'P1 - High', color: '#ff8800' },
		])
	})

	it('computes configuredTiers from config or falls back to default', () => {
		setConfig((prev) => ({
			...prev,
			tiers: undefined,
		}))
		flush()
		assert.deepEqual(
			configuredTiers().map((t) => t.id),
			['1', '2', '3'],
		)
		assert.equal(configuredTiers()[0].name, 'Tier 1')

		setConfig((prev) => ({
			...prev,
			tiers: [
				{
					id: 'core',
					name: 'Core',
					title: 'Invariants',
					summary: 'Zero-CGO rules',
					color: '#3b82f6',
				},
				{
					id: 'extended',
					name: 'Extended',
					title: 'Details',
					summary: 'Implementation rules',
					color: '#10b981',
				},
			],
		}))
		flush()
		assert.deepEqual(
			configuredTiers().map((t) => t.id),
			['core', 'extended'],
		)
		assert.equal(configuredTiers()[0].title, 'Invariants')
	})

	it('reactively sorts columnTasks based on activeSortMode and resets to default', () => {
		setConfig((prev) => ({
			...prev,
			board: {
				...prev.board,
				columns: [
					{ id: 'backlog', name: 'Backlog', color: '#94a3b8' },
					{ id: 'in_progress', name: 'In Progress', color: '#fbbf24' },
				],
			},
		}))

		setTasks([
			{
				id: 't-1',
				title: 'Zebra',
				status: 'backlog',
				priority: 'low',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				changed_at: '2026-09-01T00:00:00Z',
			},
			{
				id: 't-2',
				title: 'Apple',
				status: 'backlog',
				priority: 'critical',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				changed_at: '2026-09-02T00:00:00Z',
			},
			{
				id: 't-3',
				title: 'Mango',
				status: 'backlog',
				priority: 'medium',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				changed_at: '2026-09-03T00:00:00Z',
			},
		])

		// 1. Default sort: Priority critical (t-2) > medium (t-3) > low (t-1)
		setSortMode('default')
		flush()
		assert.deepEqual(
			columnTasks().backlog.map((t) => t.id),
			['t-2', 't-3', 't-1'],
		)

		// 2. Alphabetical sort: Apple (t-2) > Mango (t-3) > Zebra (t-1)
		setSortMode('title')
		flush()
		assert.deepEqual(
			columnTasks().backlog.map((t) => t.id),
			['t-2', 't-3', 't-1'],
		)

		// 3. Recently changed sort: t-3 (Sep 03) > t-2 (Sep 02) > t-1 (Sep 01)
		setSortMode('changed_at')
		flush()
		assert.deepEqual(
			columnTasks().backlog.map((t) => t.id),
			['t-3', 't-2', 't-1'],
		)

		// 4. Reset filters resets activeSortMode to default
		resetFilters()
		flush()
		assert.equal(activeSortMode(), 'default')
		assert.deepEqual(
			columnTasks().backlog.map((t) => t.id),
			['t-2', 't-3', 't-1'],
		)
	})

	it('supports independent per-column sorting via columnSortModes', () => {
		setConfig((prev) => ({
			...prev,
			board: {
				...prev.board,
				columns: [
					{ id: 'backlog', name: 'Backlog', color: '#94a3b8' },
					{ id: 'ready', name: 'Ready', color: '#60a5fa' },
				],
			},
		}))

		setTasks([
			{
				id: 'b-1',
				title: 'Zebra',
				status: 'backlog',
				priority: 'low',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				changed_at: '2026-09-01T00:00:00Z',
			},
			{
				id: 'b-2',
				title: 'Apple',
				status: 'backlog',
				priority: 'critical',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				changed_at: '2026-09-02T00:00:00Z',
			},
			{
				id: 'r-1',
				title: 'Beta',
				status: 'ready',
				priority: 'medium',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				created_at: '2026-09-01T00:00:00Z',
			},
			{
				id: 'r-2',
				title: 'Alpha',
				status: 'ready',
				priority: 'high',
				tags: [],
				summary: '',
				dependencies: [],
				body: '',
				total_criteria: 0,
				completed_criteria: 0,
				created_at: '2026-09-03T00:00:00Z',
			},
		])
		flush()

		// Initially both default
		assert.equal(getColumnSortMode('backlog'), 'default')
		assert.equal(getColumnSortMode('ready'), 'default')

		// Set backlog to 'changed_at' and ready to 'title'
		setColumnSortMode('backlog', 'changed_at')
		setColumnSortMode('ready', 'title')
		flush()

		assert.equal(getColumnSortMode('backlog'), 'changed_at')
		assert.equal(getColumnSortMode('ready'), 'title')

		// Backlog sorted by changed_at desc: b-2 (Sep 02) > b-1 (Sep 01)
		assert.deepEqual(
			columnTasks().backlog.map((t) => t.id),
			['b-2', 'b-1'],
		)

		// Ready sorted by title A-Z: Alpha (r-2) > Beta (r-1)
		assert.deepEqual(
			columnTasks().ready.map((t) => t.id),
			['r-2', 'r-1'],
		)

		// Reset filters resets all column sorts
		resetFilters()
		flush()
		assert.deepEqual(columnSortModes(), {})
		assert.equal(getColumnSortMode('backlog'), 'default')
		assert.equal(getColumnSortMode('ready'), 'default')
	})

	it('manages decisions, pending count, cross-entity links, and mutations', async () => {
		setDecisions([])
		flush()
		assert.equal(pendingDecisionsCount(), 0)

		upsertDecision({
			id: '261216-b-decision',
			title: 'Second Decision',
			status: 'answered',
			priority: 'medium',
			summary: 'Answered choice',
			selection_mode: 'single',
			tasks: ['t-1'],
			milestones: ['m-1'],
			strategies: ['s-1'],
			glossary: ['g-1'],
			decisions: ['261216-a-decision'],
			tags: ['api'],
		})
		upsertDecision({
			id: '261216-a-decision',
			title: 'First Decision',
			status: 'pending',
			priority: 'high',
			summary: 'Pending choice',
			selection_mode: 'multi',
			tasks: ['t-1'],
			linked_by_decisions: ['261216-b-decision'],
			tags: ['ui'],
		})
		flush()

		// Sorted deterministically by ID ascending
		assert.deepEqual(
			decisions().map((d) => d.id),
			['261216-a-decision', '261216-b-decision'],
		)
		assert.equal(pendingDecisionsCount(), 1)
		assert.equal(decisionsLinkedTo('task', 't-1').length, 2)
		assert.equal(decisionsLinkedTo('milestone', 'm-1').length, 1)
		assert.equal(decisionsLinkedTo('strategy', 's-1').length, 1)
		assert.equal(decisionsLinkedTo('glossary', 'g-1').length, 1)
		assert.deepEqual(
			decisionsLinkedTo('decision', '261216-a-decision').map((d) => d.id),
			['261216-b-decision'],
		)
		assert.deepEqual(
			decisionsLinkedTo('decision', '261216-b-decision').map((d) => d.id),
			['261216-a-decision'],
		)

		// Test answerDecision and updateDecisionStatus through custom transport
		const calls: Array<{ method: string; path: string; body: unknown }> = []
		const fakeTransport: JokatekoTransport = {
			mode: 'live',
			async request(method, path, body) {
				calls.push({ method, path, body })
				if (path.endsWith('/answer')) {
					return {
						ok: true,
						status: 200,
						data: {
							id: '261216-a-decision',
							title: 'First Decision',
							status: 'answered',
							priority: 'high',
							summary: 'Pending choice',
							selection_mode: 'multi',
							selected_options: ['opt-1'],
							answer: 'Looks good',
							tags: ['ui'],
						} as never,
					}
				}
				return {
					ok: true,
					status: 200,
					data: {
						id: '261216-a-decision',
						title: 'First Decision',
						status: 'dismissed',
						priority: 'high',
						summary: 'Pending choice',
						selection_mode: 'multi',
						tags: ['ui'],
					} as never,
				}
			},
			subscribe: () => () => {},
			resolveMediaUrl: (id) => `/api/media/${id}`,
		}

		setTransport(fakeTransport)
		try {
			const answered = await answerDecision('261216-a-decision', {
				selected_options: ['opt-1'],
				answer: 'Looks good',
			})
			flush()
			assert.equal(answered.status, 'answered')
			assert.equal(pendingDecisionsCount(), 0)
			assert.equal(calls[0].method, 'POST')
			assert.equal(calls[0].path, '/api/decisions/261216-a-decision/answer')

			const dismissed = await updateDecisionStatus('261216-a-decision', {
				status: 'dismissed',
			})
			flush()
			assert.equal(dismissed.status, 'dismissed')
			assert.equal(calls[1].method, 'PUT')
			assert.equal(calls[1].path, '/api/decisions/261216-a-decision/status')
		} finally {
			resetTransport()
		}

		// Removing active decision clears activeDecisionId
		setActiveDecisionId('261216-a-decision')
		flush()
		removeDecision('261216-a-decision')
		flush()
		assert.equal(activeDecisionId(), null)
		assert.equal(decisions().length, 1)

		setDecisions([])
		flush()
	})

	it('reactively derives referencedByDecisionIds on live upsert, unlink, and delete', () => {
		setDecisions([
			{
				id: '261216-root-dec',
				title: 'Root Decision',
				status: 'answered',
				priority: 'high',
				summary: 'Initial choice',
				selection_mode: 'single',
				linked_by_decisions: ['261216-initial-ref'],
				tags: [],
			},
			{
				id: '261216-initial-ref',
				title: 'Initial Referencer',
				status: 'pending',
				priority: 'medium',
				summary: 'Already linked at initial load',
				selection_mode: 'none',
				decisions: ['261216-root-dec'],
				tags: [],
			},
		])
		flush()

		const getRoot = () => {
			const item = decisions().find((d) => d.id === '261216-root-dec')
			assert.ok(item)
			return item
		}

		assert.deepEqual(referencedByDecisionIds(getRoot()), ['261216-initial-ref'])

		// 1. Live SSE adds a follow-up decision linking to root without updating root's payload
		upsertDecision({
			id: '261216-followup-dec',
			title: 'Follow-up Decision',
			status: 'pending',
			priority: 'medium',
			summary: 'Added later via SSE',
			selection_mode: 'none',
			decisions: ['261216-root-dec'],
			tags: [],
		})
		flush()
		assert.deepEqual(referencedByDecisionIds(getRoot()), [
			'261216-followup-dec',
			'261216-initial-ref',
		])

		// 2. Live SSE updates initial referencer to remove its link to root
		upsertDecision({
			id: '261216-initial-ref',
			title: 'Initial Referencer',
			status: 'pending',
			priority: 'medium',
			summary: 'Unlinked from root',
			selection_mode: 'none',
			decisions: [],
			tags: [],
		})
		flush()
		assert.deepEqual(referencedByDecisionIds(getRoot()), [
			'261216-followup-dec',
		])

		// 3. Live SSE deletes both referencers: no stale ghost IDs remain
		removeDecision('261216-initial-ref')
		removeDecision('261216-followup-dec')
		flush()
		assert.deepEqual(referencedByDecisionIds(getRoot()), [])

		setDecisions([])
		flush()
	})
})
