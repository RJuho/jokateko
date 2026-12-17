import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { startTestServer, type TestServerInstance } from './helpers/test-server'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

// Minimal valid 16x16 WebP image (RIFF + WEBP) decodable by Chromium
const SAMPLE_WEBP_BYTES = Buffer.from(
	'UklGRnwCAABXRUJQVlA4WAoAAAAgAAAADwAADwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggjgAAADAFAJ0BKhAAEAAAwBIlsAJ0ugH4AUoD+AfkB/AN4A/gH5AXv/6AH8A3gD+q/wDrAAgAAP7mEN/4kI//iKkf/+Hcj/2GWSLvOK61iyev0MumXdTo1v+6jvoZZJuaoref91HflQEXjL3ste0VT/82e/eDta+A8xibI3OjCJtQwNbN3taace9qW8RQl4CQAAA=',
	'base64',
)

// Minimal valid WebM/VP8 video playable by Chromium
const SAMPLE_WEBM_BYTES = Buffer.from(
	'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAIYEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgdRNu4xTq4QcU7trU6yCAgbsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBEiYQ/gAAATYCGQ2hyb21lV0GGQ2hyb21lFlSua7yuuteBAXPFh+Xj9tkKnw+DgQFV7oEBhoVWX1ZQOOCdsIEQuoEQU8CBAVWwkFWxgQFVuYECVbqBDVW7gQEfQ7Z1AQAAAAAAASbngQCgQSChQPSBAAAAMAgAnQEqEAAQAAAHCIWFiJmEiAEkEBOtUB/AH9AacD/AfwB3AH8Ad4B/gO8A8AD+gPAA/wH+AmaA6qD+X/lXzgPqA7+YUYVjdVwA/vuh/MvjMzOjSawFwCsJ+5n8FGg/lE9qDDIbtyBGC/6I6u8RYzBYfMPiX+U/5NxOgW1B3kZun/40WJWSN+v7Bq3eJI2/ffMyANFx53Z9VpiaP9DKMgtgcSQvaxpRcAIbRZTb/jRb9nY36/slSqwkjYGOf/9DFl6cG+lNbLgD88bzFMl3gnqHhrKO+FJE+usZCOa3rk9xlf+hjC/uDfStH6fqP/YAdaGmpqTugQGlnxACAJ0BKhAAEAAAxwiFhYiZhIgEAgAMDWAA/v9v2AAcU7trjbuLs4EAt4b3gQHxgdQ=',
	'base64',
)

async function callMcpTool<T = Record<string, unknown>>(
	baseUrl: string,
	name: string,
	args: Record<string, unknown>,
): Promise<T> {
	const resp = await fetch(`${baseUrl}/api/mcp`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: { name, arguments: args },
		}),
	})
	const text = await resp.text()
	if (!resp.ok) {
		throw new Error(`MCP ${name} failed (${resp.status}): ${text}`)
	}
	const ct = resp.headers.get('content-type') || ''
	let payload: {
		error?: { message: string }
		result?: { isError?: boolean; structuredContent?: T; content?: Array<{ text?: string }> }
	}
	if (ct.includes('text/event-stream')) {
		const dataLines = text
			.split(/\r?\n/)
			.filter((l) => l.startsWith('data:'))
			.map((l) => l.slice('data:'.length).trim())
			.filter(Boolean)
		payload = JSON.parse(dataLines[dataLines.length - 1])
	} else {
		payload = JSON.parse(text)
	}
	if (payload.error) throw new Error(payload.error.message)
	if (payload.result?.isError) {
		throw new Error(
			payload.result.content?.map((c) => c.text ?? '').join('\n') || 'MCP error',
		)
	}
	return payload.result?.structuredContent as T
}

async function selectTheme(page: Page, theme: 'winter' | 'sunset' | 'black') {
	const root = page.locator('html')
	const toggle = page.locator('[data-testid="theme-controller-toggle"]')
	await expect(toggle).toBeVisible()
	const clicks = theme === 'winter' ? 1 : theme === 'sunset' ? 2 : 3
	for (let i = 0; i < clicks; i++) {
		await toggle.click()
	}
	await expect(root).toHaveAttribute('data-theme', theme)
}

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
	let decisionDetailId = ''

	test.beforeAll(async () => {
		server = await startTestServer({
			seed: (dir) => {
				const assetsDir = join(dir, 'assets')
				mkdirSync(assetsDir, { recursive: true })
				writeFileSync(join(assetsDir, 'a11y-available.webp'), SAMPLE_WEBP_BYTES)
				writeFileSync(join(assetsDir, 'a11y-missing.webp'), SAMPLE_WEBP_BYTES)
				writeFileSync(join(assetsDir, 'a11y-loop.webm'), SAMPLE_WEBM_BYTES)
				writeFileSync(join(assetsDir, 'a11y-missing.webm'), SAMPLE_WEBM_BYTES)
			},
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

		const primaryDecision = await callMcpTool<{ id: string }>(
			server.url,
			'ask_decision',
			{
				title: 'Approve Accessible Media Cards',
				summary: 'Verify WCAG contrast for badges, composer, available and missing media.',
				question:
					'Inspect the **available preview** and the **missing media fallback** before approving.',
				media: [
					{
						path: 'assets/a11y-available.webp',
						alt: 'Available mockup screenshot for accessibility audit',
					},
					{
						path: 'assets/a11y-missing.webp',
						alt: 'Removed mockup screenshot demonstrating fallback card',
					},
				],
				selection_mode: 'single',
				priority: 'high',
				tags: ['ui', 'frontend'],
				asked_by: 'a11y-agent',
				tasks: ['260901-a11y-backlog'],
				strategies: ['strat-architecture'],
				glossary: ['term-tasks-as-code'],
				options: [
					{
						id: 'opt-accessible',
						label: 'High-Contrast Cards with Fallback',
						recommended: true,
						current: true,
						description: 'Keeps badges, controls, and fallback cards AA compliant.',
						media: [
							{
								path: 'assets/a11y-loop.webm',
								alt: 'Available autoplay loop clip for contrast audit',
								play_type: 'autoplay-loop',
							},
						],
					},
					{
						id: 'opt-minimal',
						label: 'Text-Only Fallback Card',
						description: 'Displays structured metadata when local video is absent.',
						media: [
							{
								path: 'assets/a11y-missing.webm',
								alt: 'Removed video demonstrating missing video card',
								play_type: 'normal',
							},
						],
					},
				],
			},
		)
		decisionDetailId = primaryDecision.id

		// Create a second linked decision so list & cross-reference chips are populated
		await callMcpTool<{ id: string }>(server.url, 'ask_decision', {
			title: 'Confirm Multi-Select Keyboard Flow',
			summary: 'Follow-up accessibility check for multi-select decision cards.',
			question: 'Confirm checkbox keyboard affordances in the decision composer.',
			selection_mode: 'multi',
			priority: 'medium',
			tags: ['testing'],
			asked_by: 'a11y-agent',
			decisions: [decisionDetailId],
			options: [
				{ id: 'opt-tab', label: 'Tab navigation' },
				{ id: 'opt-space', label: 'Space toggle' },
			],
		})

		// Delete the two designated missing-media files so both available and unavailable cards render
		rmSync(join(server.dir, 'assets', 'a11y-missing.webp'))
		rmSync(join(server.dir, 'assets', 'a11y-missing.webm'))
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

	for (const theme of ['winter', 'sunset', 'black'] as const) {
		test(`Decisions list view passes WCAG 2.0/2.1 A/AA in ${theme} theme`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme: 'light' })
			await page.goto(`${server.url}/#decisions`)

			await expect(
				page.locator(`[data-testid="decision-card-${decisionDetailId}"]`),
			).toBeVisible()
			await selectTheme(page, theme)

			await expectNoAxeViolations(
				page,
				`Decisions list view (${theme} theme)`,
			)
		})

		test(`Decision detail + composer passes WCAG 2.0/2.1 A/AA in ${theme} theme`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme: 'light' })
			await page.goto(`${server.url}/#decision/${decisionDetailId}`)

			await expect(
				page.locator(`[data-testid="decision-detail-${decisionDetailId}"]`),
			).toBeVisible()
			await expect(
				page.locator('[data-testid="decision-option-recommended-opt-accessible"]'),
			).toBeVisible()
			await expect(
				page.locator('[data-testid="decision-option-current-opt-accessible"]'),
			).toBeVisible()
			await expect(
				page.locator('[data-testid="media-image-thumb"]'),
			).toBeVisible()
			await expect(
				page.locator('[data-testid="media-unavailable-card"]'),
			).toHaveCount(2)

			await selectTheme(page, theme)

			await expectNoAxeViolations(
				page,
				`Decision detail + composer (${theme} theme)`,
			)
		})

		test(`Decision image lightbox passes WCAG 2.0/2.1 A/AA in ${theme} theme`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme: 'light' })
			await page.goto(`${server.url}/#decision/${decisionDetailId}`)

			const thumb = page.locator('[data-testid="media-image-thumb"]')
			await expect(thumb).toBeVisible()
			await selectTheme(page, theme)

			await thumb.click()
			const lightbox = page.locator('[data-testid="media-lightbox"]')
			await expect(lightbox).toBeVisible()
			await expect(lightbox).toHaveCSS('opacity', '1')

			await expectNoAxeViolations(
				page,
				`Decision image lightbox (${theme} theme)`,
			)
		})
	}

	test('Decision post-submit waiting strip and all-done state pass WCAG 2.0/2.1 A/AA in winter, sunset, and black themes', async ({
		page,
	}) => {
		let localServer: TestServerInstance | undefined
		try {
			localServer = await startTestServer()

			const d1 = await callMcpTool<{ id: string }>(
				localServer.url,
				'ask_decision',
				{
					title: 'A11y Post-Submit First Decision',
					summary: 'Verify post-submit waiting strip contrast and semantics.',
					question: 'Select an option to trigger the waiting strip.',
					selection_mode: 'single',
					priority: 'high',
					options: [{ id: 'opt-first', label: 'Approve First' }],
				},
			)
			const d2 = await callMcpTool<{ id: string }>(
				localServer.url,
				'ask_decision',
				{
					title: 'A11y Post-Submit Second Decision',
					summary: 'Appears in the horizontal waiting strip.',
					question: 'Select an option to trigger the all-done state.',
					selection_mode: 'single',
					priority: 'medium',
					options: [{ id: 'opt-second', label: 'Approve Second' }],
				},
			)

			await page.emulateMedia({ colorScheme: 'light' })
			await page.goto(`${localServer.url}/#decision/${d1.id}`)
			await expect(
				page.locator(`[data-testid="decision-detail-${d1.id}"]`),
			).toBeVisible()

			// Submit Decision 1 -> horizontal waiting strip with Decision 2
			await page
				.locator('[data-testid="decision-option-input-opt-first"]')
				.check()
			await page.locator('[data-testid="decision-submit-answer"]').click()
			await expect(
				page.locator('[data-testid="decision-next-waiting"]'),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-next-card-${d2.id}"]`),
			).toBeVisible()

			// Cycle through winter -> sunset -> black on the waiting strip
			const root = page.locator('html')
			const toggle = page.locator('[data-testid="theme-controller-toggle"]')
			for (const theme of ['winter', 'sunset', 'black'] as const) {
				await toggle.click()
				await expect(root).toHaveAttribute('data-theme', theme)
				await expectNoAxeViolations(
					page,
					`Decision post-submit waiting strip (${theme} theme)`,
				)
			}

			// Navigate via waiting card to Decision 2 and submit -> all-done state
			await page.locator(`[data-testid="decision-next-card-${d2.id}"]`).click()
			await expect(
				page.locator(`[data-testid="decision-detail-${d2.id}"]`),
			).toBeVisible()
			await page
				.locator('[data-testid="decision-option-input-opt-second"]')
				.check()
			await page.locator('[data-testid="decision-submit-answer"]').click()
			await expect(
				page.locator('[data-testid="decision-next-all-done"]'),
			).toBeVisible()

			// Currently on black; cycle black -> system -> winter -> sunset -> black
			await expectNoAxeViolations(
				page,
				'Decision post-submit all-done state (black theme)',
			)
			// black -> system -> winter
			await toggle.click()
			await toggle.click()
			await expect(root).toHaveAttribute('data-theme', 'winter')
			await expectNoAxeViolations(
				page,
				'Decision post-submit all-done state (winter theme)',
			)
			// winter -> sunset
			await toggle.click()
			await expect(root).toHaveAttribute('data-theme', 'sunset')
			await expectNoAxeViolations(
				page,
				'Decision post-submit all-done state (sunset theme)',
			)
		} finally {
			if (localServer) await localServer.stop()
		}
	})
})
