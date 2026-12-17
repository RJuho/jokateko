import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { BINARY_PATH } from './helpers/paths'
import { startTestServer, type TestServerInstance } from './helpers/test-server'

// Minimal valid 16x16 WebP image (RIFF + WEBP) decodable by Chromium
const SAMPLE_WEBP_BYTES = Buffer.from(
	'UklGRnwCAABXRUJQVlA4WAoAAAAgAAAADwAADwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggjgAAADAFAJ0BKhAAEAAAwBIlsAJ0ugH4AUoD+AfkB/AN4A/gH5AXv/6AH8A3gD+q/wDrAAgAAP7mEN/4kI//iKkf/+Hcj/2GWSLvOK61iyev0MumXdTo1v+6jvoZZJuaoref91HflQEXjL3ste0VT/82e/eDta+A8xibI3OjCJtQwNbN3taace9qW8RQl4CQAAA=',
	'base64',
)

// Minimal valid WebM/VP8 video (EBML 0x1A45DFA3 + "webm") playable by Chromium
const SAMPLE_WEBM_BYTES = Buffer.from(
	'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAIYEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgdRNu4xTq4QcU7trU6yCAgbsrgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBEiYQ/gAAATYCGQ2hyb21lV0GGQ2hyb21lFlSua7yuuteBAXPFh+Xj9tkKnw+DgQFV7oEBhoVWX1ZQOOCdsIEQuoEQU8CBAVWwkFWxgQFVuYECVbqBDVW7gQEfQ7Z1AQAAAAAAASbngQCgQSChQPSBAAAAMAgAnQEqEAAQAAAHCIWFiJmEiAEkEBOtUB/AH9AacD/AfwB3AH8Ad4B/gO8A8AD+gPAA/wH+AmaA6qD+X/lXzgPqA7+YUYVjdVwA/vuh/MvjMzOjSawFwCsJ+5n8FGg/lE9qDDIbtyBGC/6I6u8RYzBYfMPiX+U/5NxOgW1B3kZun/40WJWSN+v7Bq3eJI2/ffMyANFx53Z9VpiaP9DKMgtgcSQvaxpRcAIbRZTb/jRb9nY36/slSqwkjYGOf/9DFl6cG+lNbLgD88bzFMl3gnqHhrKO+FJE+usZCOa3rk9xlf+hjC/uDfStH6fqP/YAdaGmpqTugQGlnxACAJ0BKhAAEAAAxwiFhYiZhIgEAgAMDWAA/v9v2AAcU7trjbuLs4EAt4b3gQHxgdQ=',
	'base64',
)

interface McpContentItem {
	type: string
	text?: string
}

interface McpToolResult<T = unknown> {
	content: McpContentItem[]
	structuredContent?: T
	isError?: boolean
}

let rpcSeq = 0

async function callMcpTool<T = Record<string, unknown>>(
	baseUrl: string,
	name: string,
	args: Record<string, unknown> = {},
): Promise<McpToolResult<T>> {
	const resp = await fetch(`${baseUrl}/api/mcp`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: ++rpcSeq,
			method: 'tools/call',
			params: {
				name,
				arguments: args,
			},
		}),
	})
	const bodyText = await resp.text()
	expect(
		resp.status,
		`MCP ${name} returned HTTP ${resp.status}: ${bodyText}`,
	).toBe(200)

	const contentType = resp.headers.get('content-type') || ''
	let payload: {
		error?: { code: number; message: string }
		result?: McpToolResult<T>
	}
	if (contentType.includes('text/event-stream')) {
		const dataLines = bodyText
			.split(/\r?\n/)
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice('data:'.length).trim())
			.filter(Boolean)
		expect(
			dataLines.length,
			`Expected SSE data line from MCP ${name}, got: ${bodyText}`,
		).toBeGreaterThan(0)
		payload = JSON.parse(dataLines[dataLines.length - 1])
	} else {
		payload = JSON.parse(bodyText)
	}

	if (payload.error) {
		throw new Error(
			`MCP ${name} JSON-RPC error ${payload.error.code}: ${payload.error.message}`,
		)
	}
	const result = payload.result
	if (!result) {
		throw new Error(`MCP ${name} missing result: ${bodyText}`)
	}
	if (result.isError) {
		const errText = result.content.map((c) => c.text ?? '').join('\n')
		throw new Error(`MCP ${name} tool error: ${errText}`)
	}
	return result
}

function runBinary(
	args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((resolve, reject) => {
		const proc = spawn(BINARY_PATH, args)
		let stdout = ''
		let stderr = ''
		proc.stdout?.on('data', (d) => {
			stdout += d.toString()
		})
		proc.stderr?.on('data', (d) => {
			stderr += d.toString()
		})
		proc.on('error', reject)
		proc.on('exit', (code) => {
			resolve({ code: code ?? -1, stdout, stderr })
		})
	})
}

function writeSampleMedia(workspaceDir: string) {
	const assetsDir = join(workspaceDir, 'assets')
	mkdirSync(assetsDir, { recursive: true })
	writeFileSync(join(assetsDir, 'question-mockup.webp'), SAMPLE_WEBP_BYTES)
	writeFileSync(join(assetsDir, 'option-b-preview.webp'), SAMPLE_WEBP_BYTES)
	writeFileSync(join(assetsDir, 'option-a-loop.webm'), SAMPLE_WEBM_BYTES)
	writeFileSync(join(assetsDir, 'option-b-normal.webm'), SAMPLE_WEBM_BYTES)
}

interface MediaDescriptorPayload {
	id: string
	kind: 'image' | 'video'
	alt: string
	filename: string
	mime: string
	size: number
	available?: boolean
	play_type?: string
}

interface DecisionDetailPayload {
	id: string
	title: string
	status: string
	selection_mode: string
	selected_options?: string[]
	answer?: string
	decisions?: string[]
	linked_by_decisions?: string[]
	question_media?: MediaDescriptorPayload[]
	options?: Array<{
		id: string
		label: string
		recommended?: boolean
		current?: boolean
		media?: MediaDescriptorPayload[]
	}>
}

test.describe('Decisions E2E (MCP, SSE, Media, HTTP 206, Unread Feed, Missing Media, Static Export)', () => {
	test('MCP ask_decision -> SSE live UI -> cross-links -> lightbox & HTTP 206 Range -> single/multi answer -> unread notice -> resolve & ack', async ({
		page,
	}) => {
		const TASK_ID = '261216-decision-linked-task'
		const STRATEGY_ID = 'strat-media-policy'
		const GLOSSARY_ID = 'term-decision-gate'

		let server: TestServerInstance | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer({
				customTasks: [
					{
						id: TASK_ID,
						title: 'Implement Media Playback',
						status: 'in_progress',
						priority: 'high',
						tags: ['frontend', 'ui'],
						summary: 'Task linked to a live decision',
					},
				],
				customStrategies: [
					{
						id: STRATEGY_ID,
						title: 'Media Storage Policy',
						tier: 1,
						summary: 'Keep media local and read-only',
						tags: ['backend'],
						body: '## Policy\nServe local files over HTTP 206 Range only.\n',
					},
				],
				customGlossary: [
					{
						id: GLOSSARY_ID,
						title: 'Decision Gate',
						summary: 'Human approval checkpoint triggered by an agent',
						tags: ['docs'],
						body: 'A structured async question for the human reviewer.\n',
					},
				],
				seed: (dir) => {
					writeSampleMedia(dir)
				},
			})

			// Open Web UI BEFORE calling MCP ask_decision so SSE delivery is exercised live
			await page.goto(server.url)
			await expect(page.locator(`[data-testid="task-card-${TASK_ID}"]`)).toBeVisible()
			await expect(page.locator('[data-testid="nav-decisions-badge"]')).toHaveCount(0)

			// 1. Create Decision 1 (single-select) via MCP POST /api/mcp
			const d1Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Choose Video Playback Default',
					summary: 'Select how preview clips should play in Decision cards.',
					question:
						'Review the **proposed flow** and inspect the attached mockup before choosing.',
					mermaid: 'graph TD\n  Agent[Ask Decision] --> Human[Review Media]',
					media: [
						{
							path: 'assets/question-mockup.webp',
							alt: 'Question architecture mockup screenshot',
						},
					],
					selection_mode: 'single',
					priority: 'high',
					tags: ['ui', 'frontend'],
					asked_by: 'e2e-agent',
					tasks: [TASK_ID],
					strategies: [STRATEGY_ID],
					glossary: [GLOSSARY_ID],
					options: [
						{
							id: 'opt-loop',
							label: 'Muted Autoplay Loop',
							recommended: true,
							current: true,
							description: 'Matches **current prototype** and plays silently in a loop.',
							mermaid: 'graph LR\n  Load[Load Card] --> Loop[Muted Loop]',
							media: [
								{
									path: 'assets/option-a-loop.webm',
									alt: 'Autoplay loop preview clip',
									play_type: 'autoplay-loop',
								},
							],
						},
						{
							id: 'opt-manual',
							label: 'Manual Click-to-Play',
							description: 'Requires explicit click before playback begins.',
							media: [
								{
									path: 'assets/option-b-preview.webp',
									alt: 'Manual controls static preview',
								},
								{
									path: 'assets/option-b-normal.webm',
									alt: 'Standard click-to-play demo video',
									play_type: 'normal',
								},
							],
						},
					],
				},
			)
			const d1 = d1Res.structuredContent
			expect(d1?.id).toBeTruthy()
			const d1Id = d1!.id

			const d1QuestionImage = d1!.question_media?.[0]
			const d1LoopVideo = d1!.options?.[0]?.media?.[0]
			const d1NormalVideo = d1!.options?.[1]?.media?.[1]
			expect(d1QuestionImage?.id).toBeTruthy()
			expect(d1LoopVideo?.id).toBeTruthy()
			expect(d1NormalVideo?.id).toBeTruthy()

			// 2. Create Decision 2 (multi-select) linked back to Decision 1
			const d2Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Select Supported Media Enhancements',
					summary: 'Pick all follow-up enhancements to include in v1.',
					question: 'Choose **all** follow-up features to ship with Decisions.',
					selection_mode: 'multi',
					priority: 'medium',
					tags: ['frontend'],
					asked_by: 'e2e-agent',
					decisions: [d1Id],
					options: [
						{ id: 'opt-keyboard', label: 'Keyboard Lightbox Navigation' },
						{ id: 'opt-range', label: 'HTTP 206 Byte-Range Scrubbing' },
						{ id: 'opt-fallback', label: 'Offline Alt-Text Fallback Cards' },
					],
				},
			)
			const d2 = d2Res.structuredContent
			expect(d2?.id).toBeTruthy()
			const d2Id = d2!.id

			// 3. Verify live SSE updates: pending badge updates to 2 without page reload
			const navBadge = page.locator('[data-testid="nav-decisions-badge"]')
			await expect(navBadge).toBeVisible({ timeout: 5000 })
			await expect(navBadge).toHaveText('2')

			// 4. Verify cross-links in StrategiesView and GlossaryView
			await page.locator('[data-testid="nav-tab-strategies"]').click()
			await expect(
				page.locator(`[data-testid="strategy-linked-decisions-${STRATEGY_ID}"]`),
			).toBeVisible()
			await page
				.locator(`[data-testid="strategy-linked-decision-${STRATEGY_ID}-${d1Id}"]`)
				.click()
			await expect(page).toHaveURL(new RegExp(`#decision/${d1Id}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${d1Id}"]`),
			).toBeVisible()

			// Cross-link from GlossaryView
			await page.locator('[data-testid="nav-tab-glossary"]').click()
			await expect(
				page.locator(`[data-testid="glossary-linked-decisions-${GLOSSARY_ID}"]`),
			).toBeVisible()
			await page
				.locator(`[data-testid="glossary-linked-decision-${GLOSSARY_ID}-${d1Id}"]`)
				.click()
			await expect(page).toHaveURL(new RegExp(`#decision/${d1Id}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${d1Id}"]`),
			).toBeVisible()

			// 5. Verify coexisting Recommended + Current badges on Option 1
			const recBadge = page.locator(
				'[data-testid="decision-option-recommended-opt-loop"]',
			)
			const curBadge = page.locator(
				'[data-testid="decision-option-current-opt-loop"]',
			)
			await expect(recBadge).toBeVisible()
			await expect(recBadge).toHaveText('Recommended')
			await expect(curBadge).toBeVisible()
			await expect(curBadge).toHaveText('Already done / Works like this')

			// 6. Verify Mermaid diagrams render in both question and option 1
			const questionDiagramSvg = page.locator(
				'[data-testid="decision-question-section"] [data-testid="mermaid-diagram"] .mermaid-inner svg',
			)
			await expect(questionDiagramSvg).toBeVisible({ timeout: 10000 })

			const optionDiagramSvg = page.locator(
				'[data-testid="decision-option-opt-loop"] [data-testid="mermaid-diagram"] .mermaid-inner svg',
			)
			await expect(optionDiagramSvg).toBeVisible({ timeout: 10000 })

			// 7. Verify question image loads and opens in native <dialog> lightbox, closes on Escape
			const questionThumb = page.locator(
				'[data-testid="decision-question-media"] [data-testid="media-image-thumb"]',
			)
			await expect(questionThumb).toBeVisible()
			const thumbImgLoaded = await questionThumb
				.locator('img')
				.evaluate(
					(img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
				)
			expect(thumbImgLoaded).toBe(true)

			await questionThumb.click()
			const lightbox = page.locator('[data-testid="media-lightbox"]')
			await expect(lightbox).toBeVisible()
			await expect(lightbox).toHaveAttribute('open', '')
			const lightboxImgLoaded = await lightbox
				.locator('img')
				.evaluate(
					(img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
				)
			expect(lightboxImgLoaded).toBe(true)

			await page.keyboard.press('Escape')
			await expect(lightbox).toHaveCount(0)

			// 8. Verify autoplay-loop vs normal video rendering attributes
			const loopVideo = page.locator(
				'[data-testid="decision-option-media-opt-loop"] [data-testid="media-video"]',
			)
			await expect(loopVideo).toBeVisible()
			await expect(loopVideo).toHaveAttribute('data-play-type', 'autoplay-loop')
			await expect(loopVideo).toHaveAttribute('controls', '')
			await expect(loopVideo).toHaveAttribute('playsinline', '')
			const loopProps = await loopVideo.evaluate((el: HTMLVideoElement) => ({
				muted: el.muted,
				loop: el.loop,
				autoplay: el.autoplay,
				controls: el.controls,
				error: el.error ? el.error.code : null,
			}))
			expect(loopProps.muted).toBe(true)
			expect(loopProps.loop).toBe(true)
			expect(loopProps.autoplay).toBe(true)
			expect(loopProps.controls).toBe(true)
			expect(loopProps.error).toBeNull()
			await expect(
				page.locator(
					'[data-testid="decision-option-media-opt-loop"] [data-testid="media-video-autoplay-badge"]',
				),
			).toBeVisible()

			const normalVideo = page.locator(
				'[data-testid="decision-option-media-opt-manual"] [data-testid="media-video"]',
			)
			await expect(normalVideo).toBeVisible()
			await expect(normalVideo).toHaveAttribute('data-play-type', 'normal')
			await expect(normalVideo).toHaveAttribute('controls', '')
			await expect(normalVideo).toHaveAttribute('playsinline', '')
			const normalProps = await normalVideo.evaluate((el: HTMLVideoElement) => ({
				muted: el.muted,
				loop: el.loop,
				autoplay: el.autoplay,
				controls: el.controls,
				error: el.error ? el.error.code : null,
			}))
			expect(normalProps.muted).toBe(false)
			expect(normalProps.loop).toBe(false)
			expect(normalProps.autoplay).toBe(false)
			expect(normalProps.controls).toBe(true)
			expect(normalProps.error).toBeNull()
			await expect(
				page.locator(
					'[data-testid="decision-option-media-opt-manual"] [data-testid="media-video-autoplay-badge"]',
				),
			).toHaveCount(0)

			// 9. Verify HTTP 206 Partial Content Range response and security headers on GET /api/media/{id}
			const rangeResp = await fetch(
				`${server.url}/api/media/${d1LoopVideo!.id}`,
				{
					headers: { Range: 'bytes=0-15' },
				},
			)
			expect(rangeResp.status).toBe(206)
			expect(rangeResp.headers.get('content-range')).toBe(
				`bytes 0-15/${SAMPLE_WEBM_BYTES.length}`,
			)
			expect(rangeResp.headers.get('x-content-type-options')).toBe('nosniff')
			expect(rangeResp.headers.get('content-type')).toBe('video/webm')
			const rangeBuf = Buffer.from(await rangeResp.arrayBuffer())
			expect(rangeBuf.length).toBe(16)
			expect(rangeBuf.equals(SAMPLE_WEBM_BYTES.subarray(0, 16))).toBe(true)

			// 10. Verify POST /api/media upload route does NOT exist (404 or 405)
			const uploadResp = await fetch(`${server.url}/api/media`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({}),
			})
			expect([404, 405]).toContain(uploadResp.status)

			// 11. Verify forward & reverse Decision-to-Decision navigation
			const refByBtn = page.locator(`[data-testid="decision-refby-${d2Id}"]`)
			await expect(
				page.locator('[data-testid="decision-referenced-by"]'),
			).toBeVisible()
			await expect(refByBtn).toBeVisible()
			await refByBtn.click()
			await expect(page).toHaveURL(new RegExp(`#decision/${d2Id}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${d2Id}"]`),
			).toBeVisible()

			const forwardLinkBtn = page.locator(
				`[data-testid="decision-link-decision-${d1Id}"]`,
			)
			await expect(forwardLinkBtn).toBeVisible()
			await forwardLinkBtn.click()
			await expect(page).toHaveURL(new RegExp(`#decision/${d1Id}$`))

			// 12. Human answers Decision 1 (single-select + Markdown/Mermaid comment + preview)
			const radioLoop = page.locator(
				'[data-testid="decision-option-input-opt-loop"]',
			)
			const radioManual = page.locator(
				'[data-testid="decision-option-input-opt-manual"]',
			)
			await radioManual.check()
			await expect(radioManual).toBeChecked()
			await radioLoop.check()
			await expect(radioLoop).toBeChecked()
			await expect(radioManual).not.toBeChecked()

			const answerMarkdown = [
				'Approved **muted autoplay loop** as the default.',
				'',
				'```mermaid',
				'graph LR',
				'  Human[Approved] --> Agent[Implement]',
				'```',
			].join('\n')
			await page
				.locator('[data-testid="decision-comment-input"]')
				.fill(answerMarkdown)

			// Verify Mermaid live preview tab inside composer
			await page.locator('[data-testid="decision-mermaid-preview-tab"]').click()
			await expect(
				page.locator(
					'[data-testid="decision-mermaid-preview-panel"] [data-testid="mermaid-diagram"] .mermaid-inner svg',
				),
			).toBeVisible({ timeout: 10000 })
			await page.locator('[data-testid="decision-mermaid-write-tab"]').click()

			await page.locator('[data-testid="decision-submit-answer"]').click()
			await expect(
				page.locator('[data-testid="decision-detail-status"]'),
			).toHaveText('Answered')
			await expect(navBadge).toHaveText('1')

			// 13. Human answers Decision 2 (multi-select: choose 2 options)
			await page.locator(`[data-testid="decision-refby-${d2Id}"]`).click()
			await expect(
				page.locator(`[data-testid="decision-detail-${d2Id}"]`),
			).toBeVisible()
			const cbKeyboard = page.locator(
				'[data-testid="decision-option-input-opt-keyboard"]',
			)
			const cbRange = page.locator(
				'[data-testid="decision-option-input-opt-range"]',
			)
			await cbKeyboard.check()
			await cbRange.check()
			await expect(cbKeyboard).toBeChecked()
			await expect(cbRange).toBeChecked()
			await page
				.locator('[data-testid="decision-comment-input"]')
				.fill('Ship keyboard navigation and byte-range scrubbing first.')
			await page.locator('[data-testid="decision-submit-answer"]').click()

			await expect(
				page.locator('[data-testid="decision-detail-status"]'),
			).toHaveText('Answered')
			await expect(navBadge).toHaveCount(0)

			// 14. Human adds a note to the linked Task via REST API
			const noteResp = await fetch(
				`${server.url}/api/tasks/${TASK_ID}/notes`,
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						note: 'Human review note: verify muted loop in all themes.',
					}),
				},
			)
			expect(noteResp.status).toBe(200)

			// 15. Next MCP call includes 1-line [Jokateko Notice] in content while structuredContent remains valid JSON
			const boardRes = await callMcpTool<{
				pending_decisions: number
				answered_decisions: number
				unread_changes: number
				project_name: string
			}>(server.url, 'get_board_state', {})
			const noticeTexts = boardRes.content
				.map((c) => c.text ?? '')
				.filter((text) => text.includes('[Jokateko Notice]'))
			expect(noticeTexts.length).toBe(1)
			expect(noticeTexts[0]).toContain('2 answered decisions')
			expect(noticeTexts[0]).toContain('unread human change')
			expect(noticeTexts[0]).not.toContain('\n')

			expect(boardRes.structuredContent).toBeDefined()
			expect(boardRes.structuredContent!.pending_decisions).toBe(0)
			expect(boardRes.structuredContent!.answered_decisions).toBe(2)
			expect(boardRes.structuredContent!.unread_changes).toBeGreaterThanOrEqual(1)

			// 16. Call MCP get_unread_changes: verify both answered decisions and human task note appear
			const unreadRes = await callMcpTool<{
				answered_decisions: Array<{
					id: string
					selected_options?: string[]
				}>
				answered_decisions_count: number
				changes: Array<{
					entity_type: string
					entity_id: string
					event: string
				}>
				unread_count: number
			}>(server.url, 'get_unread_changes', {})
			const unread = unreadRes.structuredContent!
			expect(unread.answered_decisions_count).toBe(2)
			const answeredIds = unread.answered_decisions.map((d) => d.id)
			expect(answeredIds).toContain(d1Id)
			expect(answeredIds).toContain(d2Id)
			expect(
				unread.changes.some(
					(ch) => ch.entity_type === 'task' && ch.entity_id === TASK_ID,
				),
			).toBe(true)

			// 17. Call MCP get_decision on Decision 1: verify selected_options, answer, linked_by_decisions
			const getD1Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'get_decision',
				{ id: d1Id },
			)
			const fetchedD1 = getD1Res.structuredContent!
			expect(fetchedD1.selected_options).toEqual(['opt-loop'])
			expect(fetchedD1.answer).toContain('Approved **muted autoplay loop**')
			expect(fetchedD1.answer).toContain('Human[Approved] --> Agent[Implement]')
			expect(fetchedD1.linked_by_decisions).toContain(d2Id)

			const getD2Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'get_decision',
				{ id: d2Id },
			)
			expect(getD2Res.structuredContent!.selected_options).toEqual([
				'opt-keyboard',
				'opt-range',
			])

			// 18. Resolve both answered decisions and acknowledge changes -> ambient notice clears
			await callMcpTool(server.url, 'update_decision_status', {
				id: d1Id,
				status: 'resolved',
				note: 'Applied muted autoplay loop default.',
			})
			await callMcpTool(server.url, 'update_decision_status', {
				id: d2Id,
				status: 'resolved',
			})
			await callMcpTool(server.url, 'acknowledge_changes', {})

			const cleanBoardRes = await callMcpTool<{
				answered_decisions: number
				unread_changes: number
			}>(server.url, 'get_board_state', {})
			const remainingNotices = cleanBoardRes.content
				.map((c) => c.text ?? '')
				.filter((text) => text.includes('[Jokateko Notice]'))
			expect(remainingNotices).toEqual([])
			expect(cleanBoardRes.structuredContent!.answered_decisions).toBe(0)
			expect(cleanBoardRes.structuredContent!.unread_changes).toBe(0)

			// Verify Decision 1 switches to read-only recorded answer via SSE once resolved
			await page.goto(`${server.url}/#decision/${d1Id}`)
			await expect(
				page.locator('[data-testid="decision-detail-status"]'),
			).toHaveText('Resolved')
			await expect(page.locator('[data-testid="decision-composer"]')).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-options-readonly"]'),
			).toBeVisible()
			await expect(
				page.locator(
					'[data-testid="decision-recorded-answer"] [data-testid="mermaid-diagram"] .mermaid-inner svg',
				),
			).toBeVisible({ timeout: 10000 })

			expect(pageErrors).toEqual([])
		} finally {
			if (server) await server.stop()
		}
	})

	test('TaskDetailModal linked decision chip navigates cleanly to #decision/<id>', async ({
		page,
	}) => {
		const TASK_ID = '261216-modal-link-task'
		let server: TestServerInstance | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer({
				customTasks: [
					{
						id: TASK_ID,
						title: 'Task With Linked Decision',
						status: 'ready',
						priority: 'high',
						tags: ['ui'],
						summary: 'Verifies clicking linked decision inside TaskDetailModal',
					},
				],
			})

			await page.goto(server.url)
			await expect(
				page.locator(`[data-testid="task-card-${TASK_ID}"]`),
			).toBeVisible()

			const created = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Modal Cross-Link Target Decision',
					summary: 'Verify navigation from TaskDetailModal to decision detail.',
					question: 'Does clicking the chip in TaskDetailModal open this decision?',
					tasks: [TASK_ID],
				},
			)
			const decId = created.structuredContent!.id

			await expect(
				page.locator('[data-testid="nav-decisions-badge"]'),
			).toHaveText('1')

			await page.locator(`[data-testid="task-card-${TASK_ID}"]`).click()
			await expect(
				page.locator('[data-testid="task-detail-modal"]'),
			).toBeVisible()
			await expect(
				page.locator('[data-testid="task-linked-decisions"]'),
			).toBeVisible()

			const chip = page.locator(
				`[data-testid="task-linked-decision-${decId}"]`,
			)
			await expect(chip).toBeVisible()
			await chip.click()

			await expect(page).toHaveURL(new RegExp(`#decision/${decId}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${decId}"]`),
			).toBeVisible()
			expect(pageErrors).toEqual([])
		} finally {
			if (server) await server.stop()
		}
	})

	test('missing-media first-class fallback cards and jokateko parse exit 0 under default ignore', async ({
		page,
	}) => {
		let server: TestServerInstance | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer({
				seed: (dir) => {
					writeSampleMedia(dir)
				},
			})

			const imageAlt = 'Deleted architecture screenshot alt description'
			const videoAlt = 'Deleted prototype animation alt description'

			const created = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Verify Missing Media Fallback',
					summary: 'Decision whose local media files are deleted later.',
					question: 'Check that missing files degrade cleanly to alt-text cards.',
					media: [{ path: 'assets/question-mockup.webp', alt: imageAlt }],
					options: [
						{
							id: 'opt-one',
							label: 'Keep Local Reference',
							media: [
								{
									path: 'assets/option-a-loop.webm',
									alt: videoAlt,
									play_type: 'autoplay-loop',
								},
							],
						},
					],
				},
			)
			const decId = created.structuredContent!.id

			// Remove the underlying local media files on disk
			rmSync(join(server.dir, 'assets', 'question-mockup.webp'))
			rmSync(join(server.dir, 'assets', 'option-a-loop.webm'))

			// Reload decision detail page and verify fallback cards + zero broken <img> tags
			await page.goto(`${server.url}/#decision/${decId}`)
			await expect(
				page.locator(`[data-testid="decision-detail-${decId}"]`),
			).toBeVisible()

			const unavailableCards = page.locator(
				'[data-testid="media-unavailable-card"]',
			)
			await expect(unavailableCards).toHaveCount(2)
			await expect(
				page.locator(
					'[data-testid="decision-question-media"] [data-testid="media-unavailable-card"]',
				),
			).toContainText(imageAlt)
			await expect(
				page.locator(
					'[data-testid="decision-option-media-opt-one"] [data-testid="media-unavailable-card"]',
				),
			).toContainText(videoAlt)

			// Zero broken <img> or <video> tags in media galleries
			await expect(
				page.locator('[data-testid="decision-question-media"] img'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-option-media-opt-one"] video'),
			).toHaveCount(0)
			expect(pageErrors).toEqual([])

			// Verify `jokateko parse` exits 0 under default missing_media_severity = "ignore"
			const parseResult = await runBinary(['parse', '-dir', server.dir])
			expect(
				parseResult.code,
				`jokateko parse failed:\nstdout: ${parseResult.stdout}\nstderr: ${parseResult.stderr}`,
			).toBe(0)
		} finally {
			if (server) await server.stop()
		}
	})

	test('static export (jokateko build --mermaidjs=none) renders Decisions read-only with alt-text cards and raw Mermaid', async ({
		page,
	}) => {
		let server: TestServerInstance | undefined
		let exportDir: string | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer({
				seed: (dir) => {
					writeSampleMedia(dir)
				},
			})

			const imageAlt = 'Static export offline question image alt text'
			const videoAlt = 'Static export offline option video alt text'

			const created = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Offline Snapshot Decision',
					summary: 'Verify read-only static export behavior for Decisions.',
					question: 'Evaluate the static export diagram and media handling.',
					mermaid: 'graph TD\n  Export[Static Export] --> Offline[Read Only]',
					media: [{ path: 'assets/question-mockup.webp', alt: imageAlt }],
					selection_mode: 'single',
					options: [
						{
							id: 'opt-static',
							label: 'Preserve Alt Text Only',
							recommended: true,
							current: true,
							description: 'Never inline binary media in static HTML.',
							mermaid: 'graph LR\n  Media[Binary] --> Alt[Alt Card]',
							media: [
								{
									path: 'assets/option-a-loop.webm',
									alt: videoAlt,
									play_type: 'autoplay-loop',
								},
							],
						},
					],
				},
			)
			const decId = created.structuredContent!.id

			// Build static export with --mermaidjs=none
			exportDir = mkdtempSync(join(tmpdir(), 'jokateko-static-decisions-'))
			const exportPath = join(exportDir, 'export.html')
			const buildRes = await runBinary([
				'build',
				'-dir',
				server.dir,
				'-out',
				exportPath,
				'--mermaidjs=none',
			])
			expect(
				buildRes.code,
				`jokateko build failed:\nstdout: ${buildRes.stdout}\nstderr: ${buildRes.stderr}`,
			).toBe(0)

			const mediaRequests: string[] = []
			const nonFileRequests: string[] = []
			page.on('request', (req) => {
				const url = req.url()
				if (url.includes('/api/media/')) {
					mediaRequests.push(url)
				}
				if (!url.startsWith('file://') && !url.startsWith('data:')) {
					nonFileRequests.push(url)
				}
			})

			// Open #decisions list view in static export (defaults to Pending tab)
			await page.goto(`file://${exportPath}#decisions`)
			await expect(
				page.locator('[data-testid="decision-filter-pending"]'),
			).toHaveAttribute('aria-pressed', 'true')
			await expect(
				page.locator(`[data-testid="decision-card-${decId}"]`),
			).toBeVisible()

			// Navigate to #decision/<id>
			await page.locator(`[data-testid="decision-open-${decId}"]`).click()
			await expect(page).toHaveURL(new RegExp(`#decision/${decId}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${decId}"]`),
			).toBeVisible()

			// Composer submit/dismiss controls are hidden; static read-only hint is shown
			await expect(page.locator('[data-testid="decision-composer"]')).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-submit-answer"]'),
			).toHaveCount(0)
			await expect(page.locator('[data-testid="decision-dismiss"]')).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-options-readonly"]'),
			).toBeVisible()
			const staticHint = page.locator(
				'[data-testid="decision-static-readonly-hint"]',
			)
			await expect(staticHint).toBeVisible()
			await expect(staticHint).toContainText('Read-only snapshot')

			// All media items render as media-unavailable-card with alt text, zero /api/media/ requests
			const cards = page.locator('[data-testid="media-unavailable-card"]')
			await expect(cards).toHaveCount(2)
			await expect(
				page.locator(
					'[data-testid="decision-question-media"] [data-testid="media-unavailable-card"]',
				),
			).toContainText(imageAlt)
			await expect(
				page.locator(
					'[data-testid="decision-option-media-opt-static"] [data-testid="media-unavailable-card"]',
				),
			).toContainText(videoAlt)
			expect(mediaRequests).toEqual([])
			expect(nonFileRequests).toEqual([])

			// Mermaid blocks stay as raw code blocks and no Mermaid composer controls appear
			await expect(
				page.locator('pre > code.language-mermaid'),
			).toHaveCount(2)
			await expect(
				page.locator('[data-testid="mermaid-diagram"]'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-mermaid-write-tab"]'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-mermaid-preview-tab"]'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-mermaid-insert"]'),
			).toHaveCount(0)

			expect(pageErrors).toEqual([])
		} finally {
			if (server) await server.stop()
			if (exportDir) rmSync(exportDir, { recursive: true, force: true })
		}
	})

	test('default Pending filter, All tab last, and status filtering across pending/answered/resolved/dismissed', async ({
		page,
	}) => {
		let server: TestServerInstance | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer()

			const dPendingRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Pending Filter Decision',
					summary: 'Should appear under default Pending filter.',
					question: 'Pending question.',
					priority: 'high',
				},
			)
			const dPendingId = dPendingRes.structuredContent!.id

			const dAnsweredRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Answered Filter Decision',
					summary: 'Should be hidden under default Pending filter.',
					question: 'Answered question.',
					priority: 'medium',
				},
			)
			const dAnsweredId = dAnsweredRes.structuredContent!.id
			const answerResp = await fetch(
				`${server.url}/api/decisions/${dAnsweredId}/answer`,
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ answer: 'Approved via REST API.' }),
				},
			)
			expect(answerResp.status).toBe(200)

			const dResolvedRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Resolved Filter Decision',
					summary: 'Resolved decision for filter coverage.',
					question: 'Resolved question.',
					priority: 'low',
				},
			)
			const dResolvedId = dResolvedRes.structuredContent!.id
			await callMcpTool(server.url, 'update_decision_status', {
				id: dResolvedId,
				status: 'resolved',
			})

			const dDismissedRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Dismissed Filter Decision',
					summary: 'Dismissed decision for filter coverage.',
					question: 'Dismissed question.',
					priority: 'low',
				},
			)
			const dDismissedId = dDismissedRes.structuredContent!.id
			await callMcpTool(server.url, 'update_decision_status', {
				id: dDismissedId,
				status: 'dismissed',
			})

			await page.goto(`${server.url}/#decisions`)

			// Default Pending tab is selected
			await expect(
				page.locator('[data-testid="decision-filter-pending"]'),
			).toHaveAttribute('aria-pressed', 'true')
			await expect(
				page.locator('[data-testid="decision-filter-all"]'),
			).toHaveAttribute('aria-pressed', 'false')

			// Status filter buttons inside .jk-tier-strip appear in exact DOM order with All last
			const filterOrder = await page
				.locator('.jk-tier-strip > button[data-testid^="decision-filter-"]')
				.evaluateAll((els) =>
					els.map((el) => el.getAttribute('data-testid')),
				)
			expect(filterOrder).toEqual([
				'decision-filter-pending',
				'decision-filter-answered',
				'decision-filter-resolved',
				'decision-filter-dismissed',
				'decision-filter-all',
			])

			// Under default Pending, only the pending decision is visible
			await expect(
				page.locator(`[data-testid="decision-card-${dPendingId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dAnsweredId}"]`),
			).toHaveCount(0)
			await expect(
				page.locator(`[data-testid="decision-card-${dResolvedId}"]`),
			).toHaveCount(0)
			await expect(
				page.locator(`[data-testid="decision-card-${dDismissedId}"]`),
			).toHaveCount(0)

			// Clicking Answered shows only answered decision
			await page.locator('[data-testid="decision-filter-answered"]').click()
			await expect(
				page.locator('[data-testid="decision-filter-answered"]'),
			).toHaveAttribute('aria-pressed', 'true')
			await expect(
				page.locator('[data-testid="decision-filter-pending"]'),
			).toHaveAttribute('aria-pressed', 'false')
			await expect(
				page.locator(`[data-testid="decision-card-${dAnsweredId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dPendingId}"]`),
			).toHaveCount(0)
			await expect(
				page.locator(`[data-testid="decision-card-${dResolvedId}"]`),
			).toHaveCount(0)
			await expect(
				page.locator(`[data-testid="decision-card-${dDismissedId}"]`),
			).toHaveCount(0)

			// Clicking Resolved shows only resolved decision
			await page.locator('[data-testid="decision-filter-resolved"]').click()
			await expect(
				page.locator(`[data-testid="decision-card-${dResolvedId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dAnsweredId}"]`),
			).toHaveCount(0)

			// Clicking Dismissed shows only dismissed decision
			await page.locator('[data-testid="decision-filter-dismissed"]').click()
			await expect(
				page.locator(`[data-testid="decision-card-${dDismissedId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dResolvedId}"]`),
			).toHaveCount(0)

			// Clicking All shows all 4 decisions
			await page.locator('[data-testid="decision-filter-all"]').click()
			await expect(
				page.locator('[data-testid="decision-filter-all"]'),
			).toHaveAttribute('aria-pressed', 'true')
			await expect(
				page.locator(`[data-testid="decision-card-${dPendingId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dAnsweredId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dResolvedId}"]`),
			).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-card-${dDismissedId}"]`),
			).toBeVisible()

			// Return to Pending and verify live SSE arrival appears without reload
			await page.locator('[data-testid="decision-filter-pending"]').click()
			const dLiveRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Live SSE Pending Decision',
					summary: 'Arrives over SSE while Pending tab is active.',
					question: 'Confirm live SSE update on default Pending tab.',
				},
			)
			const dLiveId = dLiveRes.structuredContent!.id
			await expect(
				page.locator(`[data-testid="decision-card-${dLiveId}"]`),
			).toBeVisible({ timeout: 5000 })

			expect(pageErrors).toEqual([])
		} finally {
			if (server) await server.stop()
		}
	})

	test('Decision detail timestamps left alignment, single 1px hairline seams, and full prose width', async ({
		page,
	}) => {
		let server: TestServerInstance | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer()

			const dWithTagsRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Layout Rail & Full-Width Prose Audit',
					summary: 'Checks left alignment, 1px hairline seams, and full prose width.',
					question:
						'This question paragraph should expand to the full available width inside the docs frame without hitting an artificial 72ch column cap.',
					asked_by: 'layout-auditor',
					tags: ['ui', 'frontend'],
					selection_mode: 'single',
					options: [
						{
							id: 'opt-wide',
							label: 'Full-Width Option',
							description:
								'Option description prose should also use the full available inline width without the 72ch cap.',
						},
					],
				},
			)
			const dWithTagsId = dWithTagsRes.structuredContent!.id

			const dNoTagsRes = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Layout Seam Without Tags',
					summary: 'Verifies single 1px seam when tags strip is absent.',
					question: 'Question immediately follows timestamps.',
					asked_by: 'layout-auditor',
				},
			)
			const dNoTagsId = dNoTagsRes.structuredContent!.id

			// Desktop viewport check
			await page.setViewportSize({ width: 1280, height: 720 })
			await page.goto(`${server.url}/#decision/${dWithTagsId}`)
			const detail = page.locator(`[data-testid="decision-detail-${dWithTagsId}"]`)
			await expect(detail).toBeVisible()

			const desktopMetrics = await detail.evaluate((root) => {
				const header = root.querySelector<HTMLElement>('.jk-docs-header')
				const title = root.querySelector<HTMLElement>('.jk-docs-title')
				const timestamps = root.querySelector<HTMLElement>(
					'.jk-task-detail-timestamps',
				)
				const firstCell = timestamps?.querySelector<HTMLElement>(
					'.jk-modal-ts-cell',
				)
				const nextEl = timestamps?.nextElementSibling as HTMLElement | null
				const questionProse = root.querySelector<HTMLElement>(
					'.jk-decision-prose-pad .prose',
				)
				const optionProse = root.querySelector<HTMLElement>(
					'.jk-decision-option-desc .prose',
				)

				if (
					!header
					|| !title
					|| !timestamps
					|| !firstCell
					|| !nextEl
					|| !questionProse
					|| !optionProse
				) {
					return null
				}

				const titleLeft = title.getBoundingClientRect().left
				const firstCellRect = firstCell.getBoundingClientRect()
				const firstCellPadLeft = Number.parseFloat(
					getComputedStyle(firstCell).paddingLeft,
				)
				const firstCellRail = firstCellRect.left + firstCellPadLeft

				return {
					titleLeft,
					firstCellRail,
					headerBorderBottom: getComputedStyle(header).borderBottomWidth,
					tsBorderTop: getComputedStyle(timestamps).borderTopWidth,
					tsBorderBottom: getComputedStyle(timestamps).borderBottomWidth,
					nextBorderTop: getComputedStyle(nextEl).borderTopWidth,
					nextClassName: nextEl.className,
					questionProseMaxWidth: getComputedStyle(questionProse).maxWidth,
					optionProseMaxWidth: getComputedStyle(optionProse).maxWidth,
				}
			})

			expect(desktopMetrics).not.toBeNull()
			expect(
				Math.abs(desktopMetrics!.firstCellRail - desktopMetrics!.titleLeft),
			).toBeLessThanOrEqual(1)
			expect(desktopMetrics!.headerBorderBottom).toBe('0px')
			expect(desktopMetrics!.tsBorderTop).toBe('1px')
			expect(desktopMetrics!.tsBorderBottom).toBe('0px')
			expect(desktopMetrics!.nextBorderTop).toBe('1px')
			expect(desktopMetrics!.questionProseMaxWidth).toBe('none')
			expect(desktopMetrics!.optionProseMaxWidth).toBe('none')

			// Mobile viewport check: all stacked timestamp cells align with title rail
			await page.setViewportSize({ width: 390, height: 844 })
			const mobileMetrics = await detail.evaluate((root) => {
				const header = root.querySelector<HTMLElement>('.jk-docs-header')
				const title = root.querySelector<HTMLElement>('.jk-docs-title')
				const timestamps = root.querySelector<HTMLElement>(
					'.jk-task-detail-timestamps',
				)
				const cells = Array.from(
					timestamps?.querySelectorAll<HTMLElement>('.jk-modal-ts-cell') ?? [],
				)
				const nextEl = timestamps?.nextElementSibling as HTMLElement | null

				if (!header || !title || !timestamps || cells.length === 0 || !nextEl) {
					return null
				}

				const titleLeft = title.getBoundingClientRect().left
				const cellRails = cells.map((cell) => {
					const rect = cell.getBoundingClientRect()
					return rect.left + Number.parseFloat(getComputedStyle(cell).paddingLeft)
				})

				return {
					titleLeft,
					cellRails,
					headerBorderBottom: getComputedStyle(header).borderBottomWidth,
					tsBorderTop: getComputedStyle(timestamps).borderTopWidth,
					tsBorderBottom: getComputedStyle(timestamps).borderBottomWidth,
					nextBorderTop: getComputedStyle(nextEl).borderTopWidth,
				}
			})

			expect(mobileMetrics).not.toBeNull()
			for (const rail of mobileMetrics!.cellRails) {
				expect(Math.abs(rail - mobileMetrics!.titleLeft)).toBeLessThanOrEqual(1)
			}
			expect(mobileMetrics!.headerBorderBottom).toBe('0px')
			expect(mobileMetrics!.tsBorderTop).toBe('1px')
			expect(mobileMetrics!.tsBorderBottom).toBe('0px')
			expect(mobileMetrics!.nextBorderTop).toBe('1px')

			// Verify single 1px seam when decision has no tags (question section follows timestamps directly)
			await page.setViewportSize({ width: 1280, height: 720 })
			await page.goto(`${server.url}/#decision/${dNoTagsId}`)
			const noTagsDetail = page.locator(
				`[data-testid="decision-detail-${dNoTagsId}"]`,
			)
			await expect(noTagsDetail).toBeVisible()

			const noTagsSeams = await noTagsDetail.evaluate((root) => {
				const header = root.querySelector<HTMLElement>('.jk-docs-header')
				const timestamps = root.querySelector<HTMLElement>(
					'.jk-task-detail-timestamps',
				)
				const nextEl = timestamps?.nextElementSibling as HTMLElement | null
				if (!header || !timestamps || !nextEl) return null
				return {
					headerBorderBottom: getComputedStyle(header).borderBottomWidth,
					tsBorderTop: getComputedStyle(timestamps).borderTopWidth,
					tsBorderBottom: getComputedStyle(timestamps).borderBottomWidth,
					nextTestId: nextEl.getAttribute('data-testid'),
					nextBorderTop: getComputedStyle(nextEl).borderTopWidth,
				}
			})

			expect(noTagsSeams).not.toBeNull()
			expect(noTagsSeams!.headerBorderBottom).toBe('0px')
			expect(noTagsSeams!.tsBorderTop).toBe('1px')
			expect(noTagsSeams!.tsBorderBottom).toBe('0px')
			expect(noTagsSeams!.nextTestId).toBe('decision-question-section')
			expect(noTagsSeams!.nextBorderTop).toBe('1px')

			expect(pageErrors).toEqual([])
		} finally {
			if (server) await server.stop()
		}
	})

	test('post-submit Waiting Decisions horizontal scroll strip, navigation reset, all-done state, and SSE update', async ({
		page,
	}) => {
		let server: TestServerInstance | undefined
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		try {
			server = await startTestServer()

			const d1Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'First Pending Decision',
					summary: 'Answer this first to reveal the waiting strip.',
					question: 'Choose the initial direction.',
					selection_mode: 'single',
					priority: 'high',
					options: [
						{ id: 'opt-a', label: 'Option A' },
						{ id: 'opt-b', label: 'Option B' },
					],
				},
			)
			const d1Id = d1Res.structuredContent!.id

			const d2Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Second Pending Decision',
					summary: 'Appears in the post-submit waiting strip after Decision 1.',
					question: 'Choose the follow-up direction.',
					selection_mode: 'single',
					priority: 'medium',
					options: [
						{ id: 'opt-c', label: 'Option C' },
						{ id: 'opt-d', label: 'Option D' },
					],
				},
			)
			const d2Id = d2Res.structuredContent!.id

			await page.goto(`${server.url}/#decision/${d1Id}`)
			await expect(
				page.locator(`[data-testid="decision-detail-${d1Id}"]`),
			).toBeVisible()

			// Before submitting Decision 1, waiting strip is not rendered
			const nextWaiting = page.locator('[data-testid="decision-next-waiting"]')
			await expect(nextWaiting).toHaveCount(0)

			// Submit Decision 1 while Decision 2 is still pending
			await page.locator('[data-testid="decision-option-input-opt-a"]').check()
			await page.locator('[data-testid="decision-submit-answer"]').click()
			await expect(
				page.locator('[data-testid="decision-detail-status"]'),
			).toHaveText('Answered')

			// Post-submit waiting strip appears immediately below .jk-decision-composer-actions
			await expect(nextWaiting).toBeVisible()
			const actionsBox = await page
				.locator('[data-testid="decision-composer"] .jk-decision-composer-actions')
				.boundingBox()
			const nextBox = await nextWaiting.boundingBox()
			expect(actionsBox).not.toBeNull()
			expect(nextBox).not.toBeNull()
			expect(nextBox!.y).toBeGreaterThanOrEqual(
				actionsBox!.y + actionsBox!.height - 1,
			)

			// Count badge shows 1 and Decision 2 card is visible inside the horizontal scroll strip
			await expect(
				page.locator('[data-testid="decision-next-waiting-count"]'),
			).toHaveText('1')
			await expect(
				page.locator('[data-testid="decision-next-all-done"]'),
			).toHaveCount(0)

			const scrollContainer = nextWaiting.locator('.jk-decision-next-scroll')
			await expect(scrollContainer).toHaveCSS('overflow-x', 'auto')

			const d2NextCard = scrollContainer.locator(
				`[data-testid="decision-next-card-${d2Id}"]`,
			)
			await expect(d2NextCard).toBeVisible()
			await expect(
				page.locator(`[data-testid="decision-next-card-${d1Id}"]`),
			).toHaveCount(0)

			// Clicking the waiting card navigates to Decision 2 and resets/hides the waiting strip
			await d2NextCard.click()
			await expect(page).toHaveURL(new RegExp(`#decision/${d2Id}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${d2Id}"]`),
			).toBeVisible()
			await expect(nextWaiting).toHaveCount(0)

			// Submit Decision 2 (0 pending Decisions remaining) -> All-done state appears
			await page.locator('[data-testid="decision-option-input-opt-c"]').check()
			await page.locator('[data-testid="decision-submit-answer"]').click()
			await expect(
				page.locator('[data-testid="decision-detail-status"]'),
			).toHaveText('Answered')

			await expect(nextWaiting).toBeVisible()
			await expect(
				page.locator('[data-testid="decision-next-waiting-count"]'),
			).toHaveCount(0)
			const allDone = page.locator('[data-testid="decision-next-all-done"]')
			await expect(allDone).toBeVisible()
			await expect(allDone).toContainText(
				'All done, no decisions waiting right now.',
			)

			// Live SSE arrival of a 3rd pending decision replaces All-done with the waiting card
			const d3Res = await callMcpTool<DecisionDetailPayload>(
				server.url,
				'ask_decision',
				{
					title: 'Third Pending Decision via SSE',
					summary: 'Verifies live SSE update and keyboard navigation.',
					question: 'Confirm keyboard navigation from the waiting strip.',
				},
			)
			const d3Id = d3Res.structuredContent!.id
			const d3NextCard = page.locator(
				`[data-testid="decision-next-card-${d3Id}"]`,
			)
			await expect(d3NextCard).toBeVisible({ timeout: 5000 })
			await expect(allDone).toHaveCount(0)
			await expect(
				page.locator('[data-testid="decision-next-waiting-count"]'),
			).toHaveText('1')

			// Keyboard activation on the waiting card navigates to Decision 3 and resets the strip
			await d3NextCard.focus()
			await page.keyboard.press('Enter')
			await expect(page).toHaveURL(new RegExp(`#decision/${d3Id}$`))
			await expect(
				page.locator(`[data-testid="decision-detail-${d3Id}"]`),
			).toBeVisible()
			await expect(nextWaiting).toHaveCount(0)

			expect(pageErrors).toEqual([])
		} finally {
			if (server) await server.stop()
		}
	})
})
