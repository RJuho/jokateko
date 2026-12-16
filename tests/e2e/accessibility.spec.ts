import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { startTestServer, type TestServerInstance } from './helpers/test-server'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

async function waitForFiniteAnimations(page: Page) {
	await page.evaluate(async () => {
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => resolve()),
		)
		const finite = document
			.getAnimations()
			.filter(
				(animation) =>
					animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY,
			)
		await Promise.all(finite.map((animation) => animation.finished.catch(() => {})))
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => resolve()),
		)
	})
}

async function expectNoAxeViolations(page: Page, context: string) {
	await waitForFiniteAnimations(page)
	const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()

	const summary = results.violations
		.map((v) => {
			const nodes = v.nodes
				.map(
					(n) =>
						`    - target: ${n.target.join(', ')}\n      html: ${n.html}\n      summary: ${n.failureSummary ?? ''}`,
				)
				.join('\n')
			return `[${v.impact ?? 'unknown'}] ${v.id}: ${v.help}\n  helpUrl: ${v.helpUrl}\n${nodes}`
		})
		.join('\n\n')

	expect(
		results.violations,
		`WCAG 2.0/2.1 A/AA violations in ${context}:\n\n${summary}`,
	).toEqual([])
}

test.describe('Accessibility (WCAG 2.0/2.1 A & AA via @axe-core/playwright)', () => {
	let server: TestServerInstance

	test.beforeAll(async () => {
		server = await startTestServer({
			customMilestones: [
				{
					id: 'm-launch-v1',
					title: 'Launch Version 1.0',
					status: 'open',
					target_date: '2026-09-18',
					summary: 'Final stabilization and public release',
				},
				{
					id: 'm-completed-v0',
					title: 'Completed Release 0.1',
					status: 'closed',
					summary: 'Initial prototype milestone',
				},
			],
			customTasks: [
				{
					id: '260901-a11y-backlog',
					title: 'Backlog Architecture Spec',
					status: 'backlog',
					priority: 'high',
					milestone: 'm-launch-v1',
					tags: ['architecture', 'docs'],
					summary: 'Draft architecture specification for transport layer',
					target_at: '2026-09-08T09:00:00Z',
					body: '## Specification\nEnsure full WCAG 2.1 AA compliance.\n\n## Acceptance Criteria\n- [ ] Keyboard navigation works\n- [x] Contrast ratio passes\n',
				},
				{
					id: '260901-a11y-ready',
					title: 'Ready Keyboard Navigation',
					status: 'ready',
					priority: 'medium',
					tags: ['frontend', 'ui'],
					summary: 'Verify keyboard focus management across modals',
					changed_at: '2026-09-10T10:00:00Z',
				},
				{
					id: '260901-a11y-progress',
					title: 'In Progress Core Engine',
					status: 'in_progress',
					priority: 'critical',
					milestone: 'm-launch-v1',
					tags: ['backend', 'engine'],
					summary: 'Implement pure Go engine with zero CGO',
					target_at: '2026-09-15T12:00:00Z',
				},
				{
					id: '260901-a11y-review',
					title: 'In Review Contrast Audit',
					status: 'in_review',
					priority: 'high',
					tags: ['ui', 'testing'],
					summary: 'Verify theme color contrast across all views',
					target_at: '2026-09-16T14:00:00Z',
				},
				{
					id: '260901-a11y-done',
					title: 'Done Initial Workspace',
					status: 'done',
					priority: 'low',
					tags: ['build'],
					summary: 'Configure workspace packages and build pipeline',
					changed_at: '2026-09-22T14:00:00Z',
				},
			],
			customStrategies: [
				{
					id: 'strat-architecture',
					title: 'Zero-Dependency Architecture',
					tier: 1,
					summary: 'Local-first Markdown storage with embedded Web UI',
					tags: ['architecture', 'core'],
					body: '## Principles\n- Markdown files are the single source of truth.\n- Zero CGO in the Go binary.\n',
				},
				{
					id: 'strat-accessibility',
					title: 'Accessibility Standards',
					tier: 2,
					summary: 'Automated WCAG 2.1 AA auditing with axe-core',
					tags: ['frontend', 'testing'],
					body: '## Requirements\nAll interactive controls must be keyboard accessible and meet contrast minimums.\n',
				},
			],
			customGlossary: [
				{
					id: 'term-tasks-as-code',
					title: 'Tasks-as-Code',
					summary: 'Storing project tasks as versioned Markdown files',
					tags: ['methodology'],
					body: 'Tasks live in `.jokateko/tasks/` alongside application source code.\n',
				},
				{
					id: 'term-sse',
					title: 'Server-Sent Events',
					summary: 'Unidirectional real-time update stream from daemon to UI',
					tags: ['backend', 'frontend'],
					body: 'Used to push filesystem updates to connected browser clients.\n',
				},
			],
		})
	})

	test.afterAll(async () => {
		if (server) {
			await server.stop()
		}
	})

	test('Board view passes WCAG 2.0/2.1 A/AA in winter (light) theme', async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: 'light' })
		await page.goto(server.url)

		const root = page.locator('html')
		const toggle = page.locator('[data-testid="theme-controller-toggle"]')
		await expect(toggle).toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-a11y-backlog"]'),
		).toBeVisible()

		// Cycle system -> winter
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme', 'winter')

		await expectNoAxeViolations(page, 'Board view (winter light theme)')
	})

	test('Board view passes WCAG 2.0/2.1 A/AA in sunset (dark) theme', async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: 'light' })
		await page.goto(server.url)

		const root = page.locator('html')
		const toggle = page.locator('[data-testid="theme-controller-toggle"]')
		await expect(toggle).toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-a11y-backlog"]'),
		).toBeVisible()

		// Cycle system -> winter -> sunset
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme', 'winter')
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme', 'sunset')

		await expectNoAxeViolations(page, 'Board view (sunset dark theme)')
	})

	test('Board view passes WCAG 2.0/2.1 A/AA in black (OLED) theme', async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: 'light' })
		await page.goto(server.url)

		const root = page.locator('html')
		const toggle = page.locator('[data-testid="theme-controller-toggle"]')
		await expect(toggle).toBeVisible()
		await expect(
			page.locator('[data-testid="task-card-260901-a11y-backlog"]'),
		).toBeVisible()

		// Cycle system -> winter -> sunset -> black
		await toggle.click()
		await toggle.click()
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme', 'black')

		await expectNoAxeViolations(page, 'Board view (black OLED theme)')
	})

	test('Task Detail Modal passes WCAG 2.0/2.1 A/AA', async ({ page }) => {
		await page.goto(server.url)

		const card = page.locator('[data-testid="task-card-260901-a11y-backlog"]')
		await expect(card).toBeVisible()
		await card.click()

		const modal = page.locator('[data-testid="task-detail-modal"]')
		await expect(modal).toBeVisible()
		await expect(modal).toHaveCSS('opacity', '1')

		await expectNoAxeViolations(page, 'Task Detail Modal')
	})

	test('Create Task Modal passes WCAG 2.0/2.1 A/AA', async ({ page }) => {
		await page.goto(server.url)

		const addBtn = page.locator('[data-testid="add-task-backlog"]')
		await expect(addBtn).toBeVisible()
		await addBtn.click()

		const modal = page.locator('[data-testid="create-task-modal"]')
		await expect(modal).toBeVisible()
		await expect(modal).toHaveCSS('opacity', '1')

		await expectNoAxeViolations(page, 'Create Task Modal')
	})

	test('About Modal (About tab) passes WCAG 2.0/2.1 A/AA', async ({ page }) => {
		await page.goto(server.url)

		const trigger = page.locator('[data-testid="about-modal-trigger"]')
		await expect(trigger).toBeVisible()
		await trigger.click()

		const modal = page.locator('[data-testid="about-modal"]')
		await expect(modal).toBeVisible()
		await expect(modal).toHaveCSS('opacity', '1')

		await expectNoAxeViolations(page, 'About Modal (About tab)')
	})

	test('About Modal (Licenses tab) passes WCAG 2.0/2.1 A/AA', async ({
		page,
	}) => {
		await page.goto(server.url)

		const trigger = page.locator('[data-testid="about-modal-trigger"]')
		await expect(trigger).toBeVisible()
		await trigger.click()

		const modal = page.locator('[data-testid="about-modal"]')
		await expect(modal).toBeVisible()
		await expect(modal).toHaveCSS('opacity', '1')

		const licensesTab = page.locator('[data-testid="licenses-tab-btn"]')
		await expect(licensesTab).toBeVisible()
		await licensesTab.click()
		await expect(
			modal.locator('[data-testid="license-package-item"]').first(),
		).toBeVisible()

		await expectNoAxeViolations(page, 'About Modal (Licenses tab)')
	})

	test('Calendar view (Month) passes WCAG 2.0/2.1 A/AA', async ({ page }) => {
		await page.goto(`${server.url}/#calendar/2026-09`)

		await expect(page.locator('[data-testid="calendar-view"]')).toBeVisible()
		await expect(
			page.locator('[data-testid="calendar-period-title"]'),
		).toContainText('September 2026')
		await expect(
			page.locator('[data-testid="calendar-task-260901-a11y-progress"]'),
		).toBeVisible()

		await expectNoAxeViolations(page, 'Calendar view (Month)')
	})

	test('Calendar view (Week) passes WCAG 2.0/2.1 A/AA', async ({ page }) => {
		await page.goto(`${server.url}/#calendar/2026-09`)

		await expect(page.locator('[data-testid="calendar-view"]')).toBeVisible()
		const weekBtn = page.locator('[data-testid="calendar-view-week"]')
		await expect(weekBtn).toBeVisible()
		await weekBtn.click()

		await expect(page).toHaveURL(/#calendar\/2026-W\d+/)
		await expect(
			page.locator('[data-testid="calendar-week-scroll-container"]'),
		).toBeVisible()

		await expectNoAxeViolations(page, 'Calendar view (Week)')
	})

	test('Strategies view (with expanded strategy card) passes WCAG 2.0/2.1 A/AA', async ({
		page,
	}) => {
		// Deep link expands the targeted strategy card immediately
		await page.goto(`${server.url}/#strategy/strat-architecture`)

		const card = page.locator('[data-testid="strategy-card-strat-architecture"]')
		await expect(card).toBeVisible()
		await expect(card).toHaveAttribute('data-open', 'true')

		await expectNoAxeViolations(
			page,
			'Strategies view (with expanded strategy card)',
		)
	})

	test('Glossary view passes WCAG 2.0/2.1 A/AA', async ({ page }) => {
		await page.goto(server.url)

		const glossaryTab = page.locator('[data-testid="nav-tab-glossary"]')
		await expect(glossaryTab).toBeVisible()
		await glossaryTab.click()

		await expect(page).toHaveURL(/#glossary/)
		const termCard = page.locator(
			'[data-testid="glossary-card-term-tasks-as-code"]',
		)
		await expect(termCard).toBeVisible()

		await expectNoAxeViolations(page, 'Glossary view')
	})
})
