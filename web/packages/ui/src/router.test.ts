import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { flush } from 'solid-js'
import { sampleSnapshot } from './fixtures/sampleData'
import {
	navigateTo,
	parseHash,
	syncFromHash,
	updateDocumentTitle,
} from './router'
import {
	activeDecisionId,
	activeGlossaryId,
	activeStrategyId,
	activeTab,
	activeTaskDetailId,
	filters,
	initFromSnapshot,
	setActiveDecisionId,
	setActiveGlossaryId,
	setActiveStrategyId,
	setActiveTab,
	setActiveTaskDetailId,
	setDecisions,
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
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#'), {
			tab: 'board',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#board'), {
			tab: 'board',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#strategies'), {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#glossary'), {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#decisions'), {
			tab: 'decisions',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
	})

	it('parses task, milestone, strategy, glossary, and decision routes accurately', () => {
		assert.deepEqual(parseHash('#task/260901-user-auth'), {
			tab: 'board',
			milestoneId: null,
			taskId: '260901-user-auth',
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/task/260901-user-auth'), {
			tab: 'board',
			milestoneId: null,
			taskId: '260901-user-auth',
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#milestone/m1-mvp-release'), {
			tab: 'board',
			milestoneId: 'm1-mvp-release',
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/milestone/m1-mvp-release'), {
			tab: 'board',
			milestoneId: 'm1-mvp-release',
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#strategy/strat-arch-01'), {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: 'strat-arch-01',
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/strategy/strat-arch-01'), {
			tab: 'strategies',
			milestoneId: null,
			taskId: null,
			strategyId: 'strat-arch-01',
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#glossary/term-tasks-as-code'), {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: 'term-tasks-as-code',
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/glossary/term-tasks-as-code'), {
			tab: 'glossary',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: 'term-tasks-as-code',
			decisionId: null,
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#decision/261216-choose-theme'), {
			tab: 'decisions',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: '261216-choose-theme',
			calendarPeriod: null,
		})
		assert.deepEqual(parseHash('#/decision/261216-choose-theme'), {
			tab: 'decisions',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: '261216-choose-theme',
			calendarPeriod: null,
		})
	})

	it('updates document.title dynamically based on route and store entities', () => {
		initFromSnapshot(sampleSnapshot)

		// 1. Board tab title
		setActiveTab('board')
		setActiveTaskDetailId(null)
		setMilestoneFilter(null)
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Board · Jokateko Kanban')

		// 2. Strategies tab title
		setActiveTab('strategies')
		setActiveStrategyId(null)
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Strategies · Jokateko Kanban')

		// 3. Strategy specific title
		setActiveStrategyId('strat-progressive-disclosure')
		flush()
		updateDocumentTitle()
		assert.equal(
			mockDocument.title,
			'Tiered Progressive Disclosure · Jokateko Kanban',
		)

		// 4. Glossary tab title
		setActiveTab('glossary')
		setActiveGlossaryId(null)
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Glossary · Jokateko Kanban')

		// 5. Glossary specific title
		setActiveGlossaryId('term-tasks-as-code')
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Tasks-as-Code · Jokateko Kanban')

		// 6. Milestone title
		setActiveTab('board')
		setActiveStrategyId(null)
		setActiveGlossaryId(null)
		setMilestoneFilter('m1-mvp-release')
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'v1.0 MVP Launch · Jokateko Kanban')

		// 7. Task title
		setActiveTaskDetailId('260901-user-auth')
		flush()
		updateDocumentTitle()
		assert.equal(
			mockDocument.title,
			'Implement OAuth2 and Session Authentication · Jokateko Kanban',
		)

		// 8. Decisions tab and specific decision title
		setActiveTaskDetailId(null)
		setMilestoneFilter(null)
		setDecisions([
			{
				id: '261216-choose-theme',
				title: 'Pick Default Theme',
				status: 'pending',
				priority: 'medium',
				summary: 'Choose default color palette',
				selection_mode: 'single',
				tags: [],
			},
		])
		setActiveTab('decisions')
		setActiveDecisionId(null)
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Decisions · Jokateko Kanban')

		setActiveDecisionId('261216-choose-theme')
		flush()
		updateDocumentTitle()
		assert.equal(mockDocument.title, 'Pick Default Theme · Jokateko Kanban')
	})

	it('syncs state accurately from hash', () => {
		initFromSnapshot(sampleSnapshot)
		flush()

		mockLocation.hash = '#task/260901-user-auth'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'board')
		assert.equal(activeTaskDetailId(), '260901-user-auth')

		mockLocation.hash = '#milestone/m1-mvp-release'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'board')
		assert.equal(activeTaskDetailId(), null)
		assert.equal(filters().selectedMilestone, 'm1-mvp-release')

		mockLocation.hash = '#strategies'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'strategies')
		assert.equal(activeTaskDetailId(), null)

		mockLocation.hash = '#strategy/strat-arch-01'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'strategies')
		assert.equal(activeStrategyId(), 'strat-arch-01')

		mockLocation.hash = '#glossary/term-tasks-as-code'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'glossary')
		assert.equal(activeGlossaryId(), 'term-tasks-as-code')

		// navigateTo helper
		navigateTo('glossary')
		flush()
		assert.equal(mockLocation.hash, '#glossary')
		assert.equal(activeTab(), 'glossary')

		navigateTo('task/260901-user-auth')
		flush()
		assert.equal(mockLocation.hash, '#task/260901-user-auth')
		assert.equal(activeTaskDetailId(), '260901-user-auth')

		// calendar navigation
		mockLocation.hash = '#calendar'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'calendar')

		mockLocation.hash = '#calendar/2026-09'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'calendar')

		mockLocation.hash = '#calendar/2026-09/task/260901-user-auth'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'calendar')
		assert.equal(activeTaskDetailId(), '260901-user-auth')

		// decisions navigation
		mockLocation.hash = '#decisions'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'decisions')
		assert.equal(activeDecisionId(), null)

		mockLocation.hash = '#decision/261216-choose-theme'
		syncFromHash()
		flush()
		assert.equal(activeTab(), 'decisions')
		assert.equal(activeDecisionId(), '261216-choose-theme')
	})

	it('parses calendar routes with periods, tasks, and milestones', () => {
		assert.deepEqual(parseHash('#calendar'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})

		assert.deepEqual(parseHash('#calendar/2026-09'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: '2026-09',
		})

		assert.deepEqual(parseHash('#calendar/2026-W36'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: '2026-W36',
		})

		assert.deepEqual(parseHash('#calendar/2026-09/task/task-abc'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: 'task-abc',
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: '2026-09',
		})

		assert.deepEqual(parseHash('#calendar/task/task-xyz'), {
			tab: 'calendar',
			milestoneId: null,
			taskId: 'task-xyz',
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: null,
		})

		assert.deepEqual(parseHash('#calendar/2026-09/milestone/m1-mvp'), {
			tab: 'calendar',
			milestoneId: 'm1-mvp',
			taskId: null,
			strategyId: null,
			glossaryId: null,
			decisionId: null,
			calendarPeriod: '2026-09',
		})
	})
})
