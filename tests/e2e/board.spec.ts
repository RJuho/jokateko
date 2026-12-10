import { expect, test } from '@playwright/test'
import { startTestServer } from './helpers/test-server'

test.describe('Kanban Board & Real-Time Filtering E2E', () => {
	let server

	test.beforeAll(async () => {
		server = await startTestServer({
			customMilestones: [
				{
					id: 'm-completed-v0',
					title: 'Completed Release 0.1',
					status: 'closed',
					summary: 'Archived milestone for sticky close verification',
				},
			],
			customTasks: [
				{
					id: '260901-task-alpha',
					title: 'Alpha Task Documentation',
					status: 'backlog',
					priority: 'high',
					tags: ['docs', 'architecture'],
					summary: 'Write architectural guidelines for alpha release',
				},
				{
					id: '260901-task-beta',
					title: 'Beta Implementation Engine',
					status: 'in_progress',
					priority: 'critical',
					tags: ['backend', 'engine'],
					summary: 'Implement core processing engine in pure Go',
				},
				{
					id: '260901-task-gamma',
					title: 'Gamma Frontend Component',
					status: 'done',
					priority: 'low',
					tags: ['frontend', 'ui'],
					summary: 'Build clean UI view component with Solid.js',
				},
			],
		})
	})

	test.afterAll(async () => {
		if (server) {
			await server.stop()
		}
	})

	test('renders board with configured columns and matching cards', async ({
		page,
	}) => {
		await page.goto(server.url)

		// 1. Verify live mode indicator badge (without "daemon" subtitle or blinking dot)
		const liveBadge = page.locator('[data-testid="mode-indicator-live"]')
		await expect(liveBadge).toBeVisible()
		await expect(liveBadge).not.toContainText(/daemon/i)
		await expect(liveBadge.locator('.jk-live-beacon')).toHaveCount(0)

		// 2. Verify configured columns exist
		const expectedColumns = [
			'backlog',
			'ready',
			'in_progress',
			'in_review',
			'done',
		]
		for (const col of expectedColumns) {
			const colEl = page.locator(`[data-testid="column-${col}"]`)
			await expect(colEl).toBeVisible()
		}

		// 3. Verify cards render in their respective columns
		const alphaCard = page.locator(
			'[data-testid="column-backlog"] [data-testid="task-card-260901-task-alpha"]',
		)
		await expect(alphaCard).toBeVisible()
		await expect(alphaCard).toContainText('Alpha Task Documentation')

		const betaCard = page.locator(
			'[data-testid="column-in_progress"] [data-testid="task-card-260901-task-beta"]',
		)
		await expect(betaCard).toBeVisible()
		await expect(betaCard).toContainText('Beta Implementation Engine')

		const gammaCard = page.locator(
			'[data-testid="column-done"] [data-testid="task-card-260901-task-gamma"]',
		)
		await expect(gammaCard).toBeVisible()
		await expect(gammaCard).toContainText('Gamma Frontend Component')
	})

	test('filters tasks in real time by search query', async ({ page }) => {
		await page.goto(server.url)

		const searchInput = page.locator('[data-testid="search-input"]')
		await expect(searchInput).toBeVisible()

		// Type "engine" -> only betaCard should match
		await searchInput.fill('engine')

		await expect(
			page.locator('[data-testid="task-card-260901-task-beta"]'),
		).toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-task-alpha"]'),
		).not.toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-task-gamma"]'),
		).not.toBeVisible()

		// Clear search -> all cards return
		await searchInput.fill('')
		await expect(
			page.locator('[data-testid="task-card-260901-task-alpha"]'),
		).toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-task-beta"]'),
		).toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-task-gamma"]'),
		).toBeVisible()
	})

	test('navigates between views seamlessly via tabs', async ({ page }) => {
		await page.goto(server.url)

		// Click Strategies tab
		const strategiesTab = page.locator('[data-testid="nav-tab-strategies"]')
		await strategiesTab.click()
		await expect(page).toHaveURL(/#strategies/)
		await expect(
			page.getByRole('heading', { name: 'Architectural Strategies' }),
		).toBeVisible()

		// Click Glossary tab
		const glossaryTab = page.locator('[data-testid="nav-tab-glossary"]')
		await glossaryTab.click()
		await expect(page).toHaveURL(/#glossary/)
		await expect(
			page.getByRole('heading', { name: 'Project Glossary' }),
		).toBeVisible()

		// Click Board tab
		const boardTab = page.locator('[data-testid="nav-tab-board"]')
		await boardTab.click()
		await expect(page).toHaveURL(/#board/)
		await expect(
			page.locator('[data-testid="column-in_progress"]'),
		).toBeVisible()
	})

	test('opens column detail modal when clicking column header pill', async ({
		page,
	}) => {
		await page.goto(server.url)

		// 1. Click column header pill for "in_progress"
		const pill = page.locator('[data-testid="column-header-pill-in_progress"]')
		await expect(pill).toBeVisible()
		await pill.click()

		// 2. Verify modal opened
		const modal = page.locator('[data-testid="column-detail-modal"]')
		await expect(modal).toBeVisible()
		await expect(
			page.locator('[data-testid="column-modal-badge"]'),
		).toHaveText('In Progress')
		await expect(
			page.locator('[data-testid="column-modal-id"]'),
		).toHaveText('status: in_progress')

		// 3. Verify close button closes modal
		const closeBtn = page.locator('[data-testid="column-modal-close-btn"]')
		await closeBtn.click()
		await expect(modal).not.toBeVisible()

		// 4. Test keyboard Esc dismiss
		await pill.click()
		await expect(modal).toBeVisible()
		await page.keyboard.press('Escape')
		await expect(modal).not.toBeVisible()
	})

	test('sticky Reset button is disabled on clean board, enables on filter, and resets', async ({
		page,
	}) => {
		await page.goto(server.url)

		const resetBtn = page.locator('[data-testid="filter-reset-button"]')
		await expect(resetBtn).toBeVisible()
		await expect(resetBtn).toBeDisabled()
		await expect(resetBtn).toHaveCSS('opacity', '1')

		// Toggle Backlog state filter -> Reset becomes enabled
		const backlogFilter = page.locator('[data-testid="filter-state-backlog"]')
		await backlogFilter.click()
		await expect(resetBtn).toBeEnabled()
		await expect(
			page.locator('[data-testid="task-card-260901-task-beta"]'),
		).not.toBeVisible()

		// Click Reset -> filters clear and Reset returns to disabled
		await resetBtn.click()
		await expect(resetBtn).toBeDisabled()
		await expect(
			page.locator('[data-testid="task-card-260901-task-beta"]'),
		).toBeVisible()
	})

	test('QuickNav is visible on desktop without numeric counts and board task counter shows total', async ({
		page,
	}) => {
		await page.goto(server.url)

		const quickNav = page.locator('[data-testid="column-quick-nav"]')
		await expect(quickNav).toBeVisible()

		const expectedColumns = [
			'backlog',
			'ready',
			'in_progress',
			'in_review',
			'done',
		]
		for (const col of expectedColumns) {
			const btn = page.locator(`[data-testid="quick-nav-col-${col}"]`)
			await expect(btn).toBeVisible()
			await expect(btn).not.toContainText(/\d/)
		}

		const counter = page.locator('[data-testid="board-task-counter"]')
		await expect(counter).toBeVisible()
		await expect(counter).toContainText('4 / 4')

		// Clicking QuickNav scrolls only the board container, keeping document & header pinned at x=0
		await page.locator('[data-testid="quick-nav-col-done"]').click()
		await expect
			.poll(() =>
				page.evaluate(() => document.querySelector('.jk-board')?.scrollLeft ?? 0),
			)
			.toBeGreaterThan(0)
		expect(await page.evaluate(() => window.scrollX)).toBe(0)
		const headerBox = await page.locator('header').boundingBox()
		expect(headerBox).not.toBeNull()
		expect(headerBox.x).toBe(0)

		// Filtering updates the counter
		await page.locator('[data-testid="filter-state-backlog"]').click()
		await expect(counter).toContainText('1 / 4')
	})

	test('expanding completed milestones shows sticky close button and collapses on click', async ({
		page,
	}) => {
		await page.goto(server.url)

		const hideBtn = page.locator('[data-testid="milestones-hide-completed"]')
		await expect(hideBtn).not.toBeVisible()

		const showCompletedBtn = page.locator(
			'[data-testid="milestones-show-completed"]',
		)
		await expect(showCompletedBtn).toBeVisible()
		await showCompletedBtn.click()

		await expect(hideBtn).toBeVisible()
		await expect(
			page.getByRole('button', { name: /Completed Release 0\.1/i }),
		).toBeVisible()

		await hideBtn.click()
		await expect(hideBtn).not.toBeVisible()
		await expect(showCompletedBtn).toBeVisible()
	})

	test('search shortcut keycaps are square and FilterBar scroll re-hit-tests Liquid Glass hover', async ({
		page,
	}) => {
		await page.goto(server.url)

		// 1. Verify Ctrl/Cmd and K keycaps are identical squares
		const kbds = page.locator('.jk-search-kbd .jk-kbd')
		await expect(kbds).toHaveCount(2)
		const box0 = await kbds.nth(0).boundingBox()
		const box1 = await kbds.nth(1).boundingBox()
		expect(box0).not.toBeNull()
		expect(box1).not.toBeNull()
		expect(Math.abs(box0.width - box0.height)).toBeLessThanOrEqual(1)
		expect(Math.abs(box1.width - box1.height)).toBeLessThanOrEqual(1)
		expect(Math.abs(box0.width - box1.width)).toBeLessThanOrEqual(1)

		// 2. Narrow viewport so FilterBar overflows horizontally and scrolls
		await page.setViewportSize({ width: 420, height: 800 })
		const readyBtn = page.locator('[data-testid="filter-state-ready"]')
		const readyBox = await readyBtn.boundingBox()
		expect(readyBox).not.toBeNull()

		const px = readyBox.x + readyBox.width / 2
		const py = readyBox.y + readyBox.height / 2
		await page.mouse.move(px, py)

		// Ready button receives Liquid Glass hover projection
		await expect
			.poll(() =>
				readyBtn.evaluate(
					(el) => Number.parseFloat(el.style.getPropertyValue('--glass-hover') || '0'),
				),
			)
			.toBeGreaterThan(0.5)

		// Scroll FilterBar horizontally while pointer stays stationary
		await page.locator('.jk-filterbar-scroll').evaluate((el) => {
			el.scrollLeft = 260
		})

		// Scrolled-away Ready button clears --glass-hover; new button under pointer receives it
		await expect
			.poll(() =>
				readyBtn.evaluate((el) => el.style.getPropertyValue('--glass-hover')),
			)
			.toBe('')

		await expect
			.poll(() =>
				page.evaluate(
					({ x, y }) => {
						const el = document.elementFromPoint(x, y)?.closest('.jk-glass-cell')
						if (!(el instanceof HTMLElement)) return 0
						return Number.parseFloat(
							el.style.getPropertyValue('--glass-hover') || '0',
						)
					},
					{ x: px, y: py },
				),
			)
			.toBeGreaterThan(0.5)
	})
})

test.describe('Column Detail Modal with Configured Prompts and Handled By', () => {
	let customServer

	test.beforeAll(async () => {
		customServer = await startTestServer({
			customConfig: `
version = "0"
[project]
name = "Prompt Project"

[board]
editable_states = ["backlog"]
creatable_states = ["backlog"]
default_create_state = "backlog"

[[board.columns]]
id = "backlog"
name = "Backlog"
color = "#94a3b8"
handled_by = "human"
instructions = "Triage, scope verification, and spec-first definition."

[[board.columns]]
id = "in_progress"
name = "In Progress"
color = "#f59e0b"
handled_by = "agent:coder"
instructions = "Implement pure Go code with unit tests and zero CGO."

[[board.columns]]
id = "in_review"
name = "In Review"
color = "#a855f7"
handled_by = "agent:reviewer"
instructions = "Deterministic validation and Playwright E2E testing."

[[board.columns]]
id = "done"
name = "Done"
color = "#10b981"
`,
		})
	})

	test.afterAll(async () => {
		if (customServer) {
			await customServer.stop()
		}
	})

	test('displays configured handled_by and prompt instructions in modal', async ({
		page,
	}) => {
		await page.goto(customServer.url)

		// Click "in_progress" column pill
		const inProgressPill = page.locator(
			'[data-testid="column-header-pill-in_progress"]',
		)
		await inProgressPill.click()

		const modal = page.locator('[data-testid="column-detail-modal"]')
		await expect(modal).toBeVisible()
		await expect(
			page.locator('[data-testid="column-modal-handled-by"]'),
		).toContainText('agent:coder')
		await expect(
			page.locator('[data-testid="column-modal-instructions"]'),
		).toContainText(
			'Implement pure Go code with unit tests and zero CGO.',
		)

		// Close modal
		await page.locator('[data-testid="column-modal-close"]').click()
		await expect(modal).not.toBeVisible()

		// Click "in_review" column pill
		const inReviewPill = page.locator(
			'[data-testid="column-header-pill-in_review"]',
		)
		await inReviewPill.click()
		await expect(modal).toBeVisible()
		await expect(
			page.locator('[data-testid="column-modal-handled-by"]'),
		).toContainText('agent:reviewer')
		await expect(
			page.locator('[data-testid="column-modal-instructions"]'),
		).toContainText(
			'Deterministic validation and Playwright E2E testing.',
		)
	})
})

