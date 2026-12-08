import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	activeSortMode,
	allTags,
	columnSortModes,
	columnTasks,
	config,
	configuredPriorities,
	configuredTiers,
	filteredTasks,
	getColumnSortMode,
	initFromSnapshot,
	mode,
	removeTask,
	resetFilters,
	setColumnSortMode,
	setMilestoneFilter,
	setSearchQuery,
	setSortMode,
	tasks,
	togglePriorityFilter,
	toggleStateFilter,
	toggleTagFilter,
	upsertTask,
} from './store'

describe('Preact Signals State Store', () => {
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
		})

		assert.equal(mode.value, 'static')
		assert.equal(config.value.project.name, 'Snapshot Board')
		assert.equal(tasks.value.length, 1)
		assert.equal(tasks.value[0].title, 'First Task')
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

		assert.equal(tasks.value.length, 2)
		assert.equal(tasks.value.find((t) => t.id === 't-2')?.title, 'Second Task')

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

		assert.equal(tasks.value.length, 2)
		assert.equal(
			tasks.value.find((t) => t.id === 't-2')?.title,
			'Second Task Updated',
		)
		assert.equal(tasks.value.find((t) => t.id === 't-2')?.priority, 'critical')

		// Remove task
		removeTask('t-2')
		assert.equal(tasks.value.length, 1)
		assert.equal(
			tasks.value.find((t) => t.id === 't-2'),
			undefined,
		)
	})

	it('filters tasks by search query, tags, priority, and milestone', () => {
		resetFilters()
		tasks.value = [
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
				body: 'React and Preact components',
				total_criteria: 0,
				completed_criteria: 0,
			},
		]

		// 1. Search Query across title, body, and tags
		setSearchQuery('login')
		assert.equal(filteredTasks.value.length, 1)
		assert.equal(filteredTasks.value[0].id, 't-alpha')

		setSearchQuery('cookies')
		assert.equal(filteredTasks.value.length, 1)
		assert.equal(filteredTasks.value[0].id, 't-alpha')

		setSearchQuery('security')
		assert.equal(filteredTasks.value.length, 1)
		assert.equal(filteredTasks.value[0].id, 't-alpha')

		resetFilters()

		// 2. Tag Filter
		toggleTagFilter('ui')
		assert.equal(filteredTasks.value.length, 1)
		assert.equal(filteredTasks.value[0].id, 't-beta')

		resetFilters()

		// 3. Priority Filter
		togglePriorityFilter('high')
		assert.equal(filteredTasks.value.length, 1)
		assert.equal(filteredTasks.value[0].id, 't-alpha')

		resetFilters()

		// 4. Milestone Filter
		setMilestoneFilter('m2')
		assert.equal(filteredTasks.value.length, 1)
		assert.equal(filteredTasks.value[0].id, 't-beta')

		resetFilters()

		// 5. State Filter
		toggleStateFilter('col1')
		assert.equal(filteredTasks.value.length, 2)
		toggleStateFilter('non_existent')
		assert.equal(filteredTasks.value.length, 2)
		resetFilters()
		toggleStateFilter('non_existent')
		assert.equal(filteredTasks.value.length, 0)

		resetFilters()
		assert.equal(filteredTasks.value.length, 2)
	})

	it('computes columnTasks groupings correctly', () => {
		resetFilters()
		config.value = {
			...config.value,
			board: {
				columns: [
					{ id: 'col1', name: 'Col 1', color: '#111' },
					{ id: 'col2', name: 'Col 2', color: '#222' },
				],
			},
		}

		tasks.value = [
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
		]

		const grouped = columnTasks.value
		assert.equal(grouped.col1.length, 1)
		assert.equal(grouped.col2.length, 1)
		assert.equal(grouped.col1[0].id, 't1')
		assert.equal(grouped.col2[0].id, 't2')
	})

	it('computes unique sorted allTags list', () => {
		tasks.value = [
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
		]

		assert.deepEqual(allTags.value, ['apple', 'banana', 'zebra'])
	})

	it('computes configuredPriorities from config or falls back to default', () => {
		config.value = {
			...config.value,
			priorities: undefined,
		}
		assert.deepEqual(
			configuredPriorities.value.map((p) => p.id),
			['critical', 'high', 'medium', 'low'],
		)

		config.value = {
			...config.value,
			priorities: [
				{ id: 'p0', name: 'P0 - Blocker', color: '#ff0000' },
				{ id: 'p1', name: 'P1 - High', color: '#ff8800' },
			],
		}
		assert.deepEqual(configuredPriorities.value, [
			{ id: 'p0', name: 'P0 - Blocker', color: '#ff0000' },
			{ id: 'p1', name: 'P1 - High', color: '#ff8800' },
		])
	})

	it('computes configuredTiers from config or falls back to default', () => {
		config.value = {
			...config.value,
			tiers: undefined,
		}
		assert.deepEqual(
			configuredTiers.value.map((t) => t.id),
			['1', '2', '3'],
		)
		assert.equal(configuredTiers.value[0].name, 'Tier 1')

		config.value = {
			...config.value,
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
		}
		assert.deepEqual(
			configuredTiers.value.map((t) => t.id),
			['core', 'extended'],
		)
		assert.equal(configuredTiers.value[0].title, 'Invariants')
	})

	it('reactively sorts columnTasks based on activeSortMode and resets to default', () => {
		config.value = {
			...config.value,
			board: {
				...config.value.board,
				columns: [
					{ id: 'backlog', name: 'Backlog', color: '#94a3b8' },
					{ id: 'in_progress', name: 'In Progress', color: '#fbbf24' },
				],
			},
		}

		tasks.value = [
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
		]

		// 1. Default sort: Priority critical (t-2) > medium (t-3) > low (t-1)
		setSortMode('default')
		assert.deepEqual(
			columnTasks.value.backlog.map((t) => t.id),
			['t-2', 't-3', 't-1'],
		)

		// 2. Alphabetical sort: Apple (t-2) > Mango (t-3) > Zebra (t-1)
		setSortMode('title')
		assert.deepEqual(
			columnTasks.value.backlog.map((t) => t.id),
			['t-2', 't-3', 't-1'],
		)

		// 3. Recently changed sort: t-3 (Sep 03) > t-2 (Sep 02) > t-1 (Sep 01)
		setSortMode('changed_at')
		assert.deepEqual(
			columnTasks.value.backlog.map((t) => t.id),
			['t-3', 't-2', 't-1'],
		)

		// 4. Reset filters resets activeSortMode to default
		resetFilters()
		assert.equal(activeSortMode.value, 'default')
		assert.deepEqual(
			columnTasks.value.backlog.map((t) => t.id),
			['t-2', 't-3', 't-1'],
		)
	})

	it('supports independent per-column sorting via columnSortModes', () => {
		config.value = {
			...config.value,
			board: {
				...config.value.board,
				columns: [
					{ id: 'backlog', name: 'Backlog', color: '#94a3b8' },
					{ id: 'ready', name: 'Ready', color: '#60a5fa' },
				],
			},
		}

		tasks.value = [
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
		]

		// Initially both default
		assert.equal(getColumnSortMode('backlog'), 'default')
		assert.equal(getColumnSortMode('ready'), 'default')

		// Set backlog to 'changed_at' and ready to 'title'
		setColumnSortMode('backlog', 'changed_at')
		setColumnSortMode('ready', 'title')

		assert.equal(getColumnSortMode('backlog'), 'changed_at')
		assert.equal(getColumnSortMode('ready'), 'title')

		// Backlog sorted by changed_at desc: b-2 (Sep 02) > b-1 (Sep 01)
		assert.deepEqual(
			columnTasks.value.backlog.map((t) => t.id),
			['b-2', 'b-1'],
		)

		// Ready sorted by title A-Z: Alpha (r-2) > Beta (r-1)
		assert.deepEqual(
			columnTasks.value.ready.map((t) => t.id),
			['r-2', 'r-1'],
		)

		// Reset filters resets all column sorts
		resetFilters()
		assert.deepEqual(columnSortModes.value, {})
		assert.equal(getColumnSortMode('backlog'), 'default')
		assert.equal(getColumnSortMode('ready'), 'default')
	})
})
