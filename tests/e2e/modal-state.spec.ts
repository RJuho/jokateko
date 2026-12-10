import { expect, test } from '@playwright/test'
import { startTestServer } from './helpers/test-server'

test.describe('Modal state isolation & keyboard handling', () => {
	let server

	test.beforeAll(async () => {
		server = await startTestServer({
			customTasks: [
				{
					id: 'modal-task-alpha',
					title: 'Alpha Modal Task',
					status: 'backlog',
					priority: 'high',
					tags: [],
					summary: 'Alpha summary',
				},
				{
					id: 'modal-task-beta',
					title: 'Beta Modal Task',
					status: 'backlog',
					priority: 'low',
					tags: [],
					summary: 'Beta summary',
				},
			],
			customStrategies: [
				{
					id: 'modal-strategy',
					title: 'Modal Strategy',
					tier: 1,
					summary: 'Strategy summary',
				},
			],
		})
	})

	test.afterAll(async () => {
		await server?.stop()
	})

	test('edit modal shows values of the task being edited, not a previous one', async ({
		page,
	}) => {
		await page.goto(`${server.url}/#task/modal-task-alpha`)
		await page.locator('[data-testid="edit-task-button"]').click()
		const editModal = page.locator('[data-testid="task-edit-modal"]')
		await expect(editModal).toBeVisible()
		await expect(
			page.locator('[data-testid="task-edit-title-input"]'),
		).toHaveValue('Alpha Modal Task')
		await page.keyboard.press('Escape')
		await expect(editModal).not.toBeVisible()

		await page.goto(`${server.url}/#task/modal-task-beta`)
		await page.locator('[data-testid="edit-task-button"]').click()
		await expect(editModal).toBeVisible()
		await expect(
			page.locator('[data-testid="task-edit-title-input"]'),
		).toHaveValue('Beta Modal Task')
		await expect(
			page.locator('[data-testid="task-edit-summary-input"]'),
		).toHaveValue('Beta summary')
	})

	test('create modal starts empty on every open', async ({ page }) => {
		await page.goto(server.url)
		await page.locator('[data-testid="add-task-backlog"]').click()
		const titleInput = page.locator('[data-testid="task-create-title-input"]')
		await titleInput.fill('Abandoned draft')
		await page.locator('[data-testid="create-task-cancel-button"]').click()
		await expect(
			page.locator('[data-testid="create-task-modal"]'),
		).not.toBeVisible()

		await page.locator('[data-testid="add-task-backlog"]').click()
		await expect(titleInput).toHaveValue('')
	})

	test('Escape on strategies page does not navigate to the board', async ({
		page,
	}) => {
		await page.goto(`${server.url}/#strategy/modal-strategy`)
		await expect(
			page.locator('[data-testid="strategy-card-modal-strategy"]'),
		).toBeVisible()
		await page.locator('body').click({ position: { x: 5, y: 300 } })
		await page.keyboard.press('Escape')
		await page.waitForTimeout(200)
		expect(new URL(page.url()).hash).toBe('#strategy/modal-strategy')
		await expect(page.locator('[data-testid="nav-tab-strategies"]').first()).toHaveAttribute(
			'aria-current',
			'page',
		)
	})

	test('Escape closes native dialog modals and restores focus to opener', async ({
		page,
	}) => {
		await page.goto(server.url)

		// 1. Create Task modal opened from backlog "+" button
		const addBtn = page.locator('[data-testid="add-task-backlog"]')
		await expect(addBtn).toBeVisible()
		await addBtn.focus()
		await addBtn.click()

		const createModal = page.locator('[data-testid="create-task-modal"]')
		await expect(createModal).toBeVisible()

		await page.keyboard.press('Escape')
		await expect(createModal).not.toBeVisible()
		await expect(addBtn).toBeFocused()

		// 2. About modal opened from header info button
		const aboutBtn = page.locator('[data-testid="about-modal-trigger"]')
		await expect(aboutBtn).toBeVisible()
		await aboutBtn.focus()
		await aboutBtn.click()

		const aboutModal = page.locator('[data-testid="about-modal"]')
		await expect(aboutModal).toBeVisible()

		await page.keyboard.press('Escape')
		await expect(aboutModal).not.toBeVisible()
		await expect(aboutBtn).toBeFocused()
	})

	test('theme toggle cycles system -> winter -> sunset -> black -> system with distinct backgrounds', async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: 'light' })
		await page.goto(server.url)

		const root = page.locator('html')
		const toggle = page.locator('[data-testid="theme-controller-toggle"]')
		await expect(toggle).toBeVisible()

		const getBodyBg = () =>
			page.evaluate(() => window.getComputedStyle(document.body).backgroundColor)

		// Default preference is system (resolves to winter under light colorScheme)
		await expect(root).toHaveAttribute('data-theme-pref', 'system')
		await expect(root).toHaveAttribute('data-theme', 'winter')

		// 1. system -> winter
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme-pref', 'winter')
		await expect(root).toHaveAttribute('data-theme', 'winter')
		const winterBg = await getBodyBg()

		// 2. winter -> sunset
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme-pref', 'sunset')
		await expect(root).toHaveAttribute('data-theme', 'sunset')
		const sunsetBg = await getBodyBg()

		// 3. sunset -> black
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme-pref', 'black')
		await expect(root).toHaveAttribute('data-theme', 'black')
		const blackBg = await getBodyBg()

		// 4. black -> system (resolves back to winter under light colorScheme)
		await toggle.click()
		await expect(root).toHaveAttribute('data-theme-pref', 'system')
		await expect(root).toHaveAttribute('data-theme', 'winter')

		expect(new Set([winterBg, sunsetBg, blackBg]).size).toBe(3)
	})
})
