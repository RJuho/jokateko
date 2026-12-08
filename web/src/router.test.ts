import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { sampleSnapshot } from './fixtures/sampleData'
import {
	navigateTo,
	parseHash,
	syncFromHash,
	updateDocumentTitle,
} from './router'
import {
	activeGlossaryId,
	activeStrategyId,
	activeTab,
	activeTaskDetailId,
	filters,
	initFromSnapshot,
	setMilestoneFilter,
} from './state/store'

// Setup lightweight DOM mocks for headless Node test runner
const mockLocation = { hash: '' }
const mockWindow = {
	location: mockLocation,
	history: {
		pushState: (_data: unknown, _unused: string, url: string) => {
			mockLocation.hash = url
		},
		replaceState: (_data: unknown, _unused: string, url: string) => {
			mockLocation.hash = url
		},
	},
	addEventListener: () => {},
	removeEventListener: () => {},
}
const mockDocument = { title: '' }

;(globalThis as unknown as { window: unknown }).window = mockWindow
;(globalThis as unknown as { document: unknown }).document = mockDocument
;(globalThis as unknown as { history: unknown }).history = mockWindow.history

describe('Router & URL Anchor Parser', () => {
	it('parses empty or standard anchor hashes correctly', () => {
		assert.deepEqual(parseHash(''), {
			tab: 'board',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#'), {
			tab: 'board',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#board'), {
			tab: 'board',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#strategies'), {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#glossary'), {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
	})

	it('parses task, milestone, strategy, and glossary routes accurately', () => {
		assert.deepEqual(parseHash('#task/260901-user-auth'), {
			tab: 'board',
			milestoneId: null,
			taskId: '260901-user-auth',
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/task/260901-user-auth'), {
			tab: 'board',
			milestoneId: null,
			taskId: '260901-user-auth',
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#milestone/m1-mvp-release'), {
			tab: 'board',
			milestoneId: 'm1-mvp-release',
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/milestone/m1-mvp-release'), {
			tab: 'board',
			milestoneId: 'm1-mvp-release',
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#strategy/strat-arch-01'), {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: 'strat-arch-01',
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/strategy/strat-arch-01'), {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: 'strat-arch-01',
			glossaryId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#glossary/term-tasks-as-code'), {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: 'term-tasks-as-code',
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/glossary/term-tasks-as-code'), {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: 'term-tasks-as-code',
			calendarPeriod: null,
		})
	})

	it('updates document.title dynamically based on route and store entities', () => {
		initFromSnapshot(sampleSnapshot)

		// 1. Board tab title
		activeTab.value = 'board'
		activeTaskDetailId.value = null
		setMilestoneFilter(null)
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Board · Jokateko Kanban')

		// 2. Strategies tab title
		activeTab.value = 'strategies'
		activeStrategyId.value = null
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Strategies · Jokateko Kanban')

		// 3. Strategy specific title
		activeStrategyId.value = 'strat-progressive-disclosure'
		updateDocumentTitle()
		assert.equal(
			mockDocument.title,
			'Tiered Progressive Disclosure · Jokateko Kanban',
		)

		// 4. Glossary tab title
		activeTab.value = 'glossary'
		activeGlossaryId.value = null
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Glossary · Jokateko Kanban')

		// 5. Glossary specific title
		activeGlossaryId.value = 'term-tasks-as-code'
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Tasks-as-Code · Jokateko Kanban')

		// 6. Milestone title
		activeTab.value = 'board'
		activeStrategyId.value = null
		activeGlossaryId.value = null
		setMilestoneFilter('m1-mvp-release')
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'v1.0 MVP Launch · Jokateko Kanban')

		// 7. Task title
		activeTaskDetailId.value = '260901-user-auth'
		updateDocumentTitle()
		assert.equal(
			mockDocument.title,
			'Implement OAuth2 and Session Authentication · Jokateko Kanban',
		)
	})

	it('syncs state accurately from hash', () => {
		initFromSnapshot(sampleSnapshot)

		mockLocation.hash = '#task/260901-user-auth'
		syncFromHash()
		assert.equal(activeTab.value, 'board')
		assert.equal(activeTaskDetailId.value, '260901-user-auth')

		mockLocation.hash = '#milestone/m1-mvp-release'
		syncFromHash()
		assert.equal(activeTab.value, 'board')
		assert.equal(activeTaskDetailId.value, null)
		assert.equal(filters.value.selectedMilestone, 'm1-mvp-release')

		mockLocation.hash = '#strategies'
		syncFromHash()
		assert.equal(activeTab.value, 'strategies')
		assert.equal(activeTaskDetailId.value, null)

		mockLocation.hash = '#strategy/strat-arch-01'
		syncFromHash()
		assert.equal(activeTab.value, 'strategies')
		assert.equal(activeStrategyId.value, 'strat-arch-01')

		mockLocation.hash = '#glossary/term-tasks-as-code'
		syncFromHash()
		assert.equal(activeTab.value, 'glossary')
		assert.equal(activeGlossaryId.value, 'term-tasks-as-code')

		// navigateTo helper
		navigateTo('glossary')
		assert.equal(mockLocation.hash, '#glossary')
		assert.equal(activeTab.value, 'glossary')

		navigateTo('task/260901-user-auth')
		assert.equal(mockLocation.hash, '#task/260901-user-auth')
		assert.equal(activeTaskDetailId.value, '260901-user-auth')

		// calendar navigation
		mockLocation.hash = '#calendar'
		syncFromHash()
		assert.equal(activeTab.value, 'calendar')

		mockLocation.hash = '#calendar/2026-09'
		syncFromHash()
		assert.equal(activeTab.value, 'calendar')

		mockLocation.hash = '#calendar/2026-09/task/260901-user-auth'
		syncFromHash()
		assert.equal(activeTab.value, 'calendar')
		assert.equal(activeTaskDetailId.value, '260901-user-auth')
	})

	it('parses calendar routes with periods, tasks, and milestones', () => {
		assert.deepEqual(parseHash('#calendar'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})

		assert.deepEqual(parseHash('#calendar/2026-09'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: '2026-09',
		})

		assert.deepEqual(parseHash('#calendar/2026-W36'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: '2026-W36',
		})

		assert.deepEqual(parseHash('#calendar/2026-09/task/task-abc'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: 'task-abc',
			strategyId: null,
			glossaryId: null,
			calendarPeriod: '2026-09',
		})

		assert.deepEqual(parseHash('#calendar/task/task-xyz'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: 'task-xyz',
			strategyId: null,
			glossaryId: null,
			calendarPeriod: null,
		})

		assert.deepEqual(parseHash('#calendar/2026-09/milestone/m1-mvp'), {
			tab: 'calendar',
			milestoneId: 'm1-mvp',
			taskId: null,
			strategyId: null,
			glossaryId: null,
			calendarPeriod: '2026-09',
		})
	})
})
