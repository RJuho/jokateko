import { type ChildProcess, spawn } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { BINARY_PATH, WEB_DIR } from './helpers/paths'

const PWA_DIST_DIR = join(WEB_DIR, 'apps', 'pwa', 'dist')
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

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

interface SignalRelayInstance {
	url: string
	port: number
	stop: () => Promise<void>
}

interface P2PDaemonInstance {
	dir: string
	stateDir: string
	url: string
	port: number
	stop: () => Promise<void>
}

interface PwaStaticServerInstance {
	url: string
	port: number
	setSwVersion: (version: number) => void
	stop: () => Promise<void>
}

interface LocalP2PStatusPayload {
	enabled: boolean
	auth_code?: string
	pair_url?: string
	signaling_url?: string
	signaling_connected: boolean
	peers: Array<{ id: string; device_name?: string; connection_type?: string }>
}

interface MediaDescriptorPayload {
	id: string
	kind: 'image' | 'video'
	alt: string
	filename: string
	mime: string
	size: number
}

interface DecisionDetailPayload {
	id: string
	title: string
	status: string
	question_media?: MediaDescriptorPayload[]
	options?: Array<{
		id: string
		label: string
		media?: MediaDescriptorPayload[]
	}>
}

let rpcSeq = 0

async function callMcpTool<T = Record<string, unknown>>(
	baseUrl: string,
	name: string,
	args: Record<string, unknown> = {},
): Promise<T> {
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
			params: { name, arguments: args },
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
		result?: {
			isError?: boolean
			structuredContent?: T
			content?: Array<{ text?: string }>
		}
	}
	if (contentType.includes('text/event-stream')) {
		const dataLines = bodyText
			.split(/\r?\n/)
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice('data:'.length).trim())
			.filter(Boolean)
		expect(dataLines.length).toBeGreaterThan(0)
		payload = JSON.parse(dataLines[dataLines.length - 1])
	} else {
		payload = JSON.parse(bodyText)
	}
	if (payload.error) {
		throw new Error(
			`MCP ${name} JSON-RPC error ${payload.error.code}: ${payload.error.message}`,
		)
	}
	if (payload.result?.isError) {
		throw new Error(
			payload.result.content?.map((c) => c.text ?? '').join('\n') || 'MCP error',
		)
	}
	return payload.result?.structuredContent as T
}

function stopChildProcess(proc: ChildProcess | undefined): Promise<void> {
	if (!proc || proc.killed || proc.exitCode !== null) {
		return Promise.resolve()
	}
	return new Promise<void>((resolveStop) => {
		const timer = setTimeout(() => {
			try {
				proc.kill('SIGKILL')
			} catch {
				// ignore
			}
			resolveStop()
		}, 4000)
		proc.once('exit', () => {
			clearTimeout(timer)
			resolveStop()
		})
		proc.kill('SIGTERM')
	})
}

async function startSignalRelay(): Promise<SignalRelayInstance> {
	let proc: ChildProcess | undefined
	let relayUrl = ''
	let relayPort = 0

	await new Promise<void>((resolveReady, rejectReady) => {
		proc = spawn(BINARY_PATH, ['signal', '-addr', '127.0.0.1:0'])
		let output = ''

		proc.stdout?.on('data', (chunk: Buffer) => {
			output += chunk.toString()
			const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/)
			if (match) {
				relayPort = Number.parseInt(match[1], 10)
				relayUrl = `http://127.0.0.1:${relayPort}`
				resolveReady()
			}
		})
		proc.stderr?.on('data', (chunk: Buffer) => {
			output += chunk.toString()
		})
		proc.on('error', rejectReady)
		proc.on('exit', (code) => {
			if (!relayUrl) {
				rejectReady(
					new Error(`jokateko signal exited early (${code}): ${output}`),
				)
			}
		})
		setTimeout(() => {
			if (!relayUrl) {
				rejectReady(new Error(`Timed out waiting for signaling relay: ${output}`))
			}
		}, 10_000)
	})

	return {
		url: relayUrl,
		port: relayPort,
		stop: async () => {
			await stopChildProcess(proc)
		},
	}
}

async function startP2PDaemon(options: {
	signalingUrl: string
	seed?: (dir: string) => void
}): Promise<P2PDaemonInstance> {
	const dir = mkdtempSync(join(tmpdir(), 'jokateko-p2p-e2e-ws-'))
	const stateDir = mkdtempSync(join(tmpdir(), 'jokateko-p2p-e2e-state-'))

	await new Promise<void>((resolveInit, rejectInit) => {
		const initProc = spawn(BINARY_PATH, ['init', '-dir', dir])
		let stderr = ''
		initProc.stderr?.on('data', (d: Buffer) => {
			stderr += d.toString()
		})
		initProc.on('error', rejectInit)
		initProc.on('exit', (code) => {
			if (code === 0) resolveInit()
			else rejectInit(new Error(`jokateko init failed (${code}): ${stderr}`))
		})
	})

	options.seed?.(dir)

	let proc: ChildProcess | undefined
	let daemonUrl = ''
	let daemonPort = 0

	await new Promise<void>((resolveReady, rejectReady) => {
		proc = spawn(
			BINARY_PATH,
			[
				'serve',
				'-dir',
				dir,
				'-port',
				'0',
				'-p2p',
				'-signaling-url',
				options.signalingUrl,
			],
			{
				env: {
					...process.env,
					JOKATEKO_P2P_STATE_DIR: stateDir,
				},
			},
		)
		let output = ''

		proc.stdout?.on('data', (chunk: Buffer) => {
			output += chunk.toString()
			const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/)
			if (match) {
				daemonPort = Number.parseInt(match[1], 10)
				daemonUrl = `http://127.0.0.1:${daemonPort}`
				resolveReady()
			}
		})
		proc.stderr?.on('data', (chunk: Buffer) => {
			output += chunk.toString()
		})
		proc.on('error', rejectReady)
		proc.on('exit', (code) => {
			if (!daemonUrl) {
				rejectReady(
					new Error(`jokateko serve -p2p exited early (${code}): ${output}`),
				)
			}
		})
		setTimeout(() => {
			if (!daemonUrl) {
				rejectReady(
					new Error(`Timed out waiting for P2P daemon to start: ${output}`),
				)
			}
		}, 10_000)
	})

	// Wait until daemon is healthy and signaling relay is connected
	let ready = false
	for (let i = 0; i < 60; i++) {
		try {
			const healthRes = await fetch(`${daemonUrl}/api/health`)
			if (healthRes.ok) {
				const statusRes = await fetch(`${daemonUrl}/api/local/p2p/status`)
				if (statusRes.ok) {
					const status = (await statusRes.json()) as LocalP2PStatusPayload
					if (status.enabled && status.signaling_connected && status.auth_code) {
						ready = true
						break
					}
				}
			}
		} catch {
			// retry
		}
		await new Promise((r) => setTimeout(r, 100))
	}

	if (!ready) {
		await stopChildProcess(proc)
		rmSync(dir, { recursive: true, force: true })
		rmSync(stateDir, { recursive: true, force: true })
		throw new Error(
			`P2P daemon at ${daemonUrl} did not report signaling_connected`,
		)
	}

	return {
		dir,
		stateDir,
		url: daemonUrl,
		port: daemonPort,
		stop: async () => {
			await stopChildProcess(proc)
			rmSync(dir, { recursive: true, force: true })
			rmSync(stateDir, { recursive: true, force: true })
		},
	}
}

const MIME_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
}

async function startPwaStaticServer(
	distDir: string,
): Promise<PwaStaticServerInstance> {
	if (!existsSync(join(distDir, 'index.html'))) {
		throw new Error(
			`PWA dist not found at ${distDir}. Run 'just pwa-build' first.`,
		)
	}

	let swVersion = 1
	const distRoot = resolve(distDir)

	const server: Server = createServer((req, res) => {
		const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
		const pathname = decodeURIComponent(reqUrl.pathname)

		if (pathname === '/install.sh') {
			res.writeHead(200, {
				'Content-Type': 'text/x-shellscript; charset=utf-8',
				'Cache-Control': 'no-store',
			})
			res.end('#!/bin/sh\necho ok\n')
			return
		}

		if (
			pathname === '/jokateko'
			|| pathname === '/jokateko/'
			|| pathname === '/jokateko/index.html'
		) {
			res.writeHead(200, {
				'Content-Type': 'text/html; charset=utf-8',
				'Cache-Control': 'no-store',
			})
			res.end('<html><body>demo-board</body></html>')
			return
		}

		const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
		const candidate = resolve(distRoot, normalize(relPath))
		if (!candidate.startsWith(distRoot)) {
			res.writeHead(403)
			res.end('Forbidden')
			return
		}

		if (!existsSync(candidate) || !statSync(candidate).isFile()) {
			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
			res.end('Not Found')
			return
		}

		const ext = extname(candidate).toLowerCase()
		const contentType = MIME_TYPES[ext] ?? 'application/octet-stream'

		if (pathname === '/sw.js') {
			const raw = readFileSync(candidate, 'utf8')
			const body = swVersion > 1 ? `${raw}\n// sw-version-${swVersion}\n` : raw
			res.writeHead(200, {
				'Content-Type': contentType,
				'Cache-Control': 'no-store',
			})
			res.end(body)
			return
		}

		res.writeHead(200, {
			'Content-Type': contentType,
			'Cache-Control': 'no-cache',
		})
		res.end(readFileSync(candidate))
	})

	await new Promise<void>((resolveListen, rejectListen) => {
		server.once('error', rejectListen)
		server.listen(0, '127.0.0.1', () => resolveListen())
	})

	const addr = server.address()
	if (!addr || typeof addr === 'string') {
		throw new Error('Failed to bind PWA static server')
	}

	return {
		url: `http://127.0.0.1:${addr.port}`,
		port: addr.port,
		setSwVersion(version: number) {
			swVersion = version
		},
		stop: () =>
			new Promise<void>((resolveClose) => {
				server.close(() => resolveClose())
			}),
	}
}

async function waitForServiceWorkerControl(page: Page) {
	await expect
		.poll(
			() =>
				page.evaluate(async () => {
					if (!('serviceWorker' in navigator)) return false
					const reg = await navigator.serviceWorker.getRegistration('/')
					return Boolean(reg?.active && navigator.serviceWorker.controller)
				}),
			{
				timeout: 15_000,
				message:
					'Service Worker did not activate and take control of the PWA page',
			},
		)
		.toBe(true)
}

async function waitForFiniteAnimations(page: Page) {
	await page.evaluate(async () => {
		await new Promise<void>((resolveFrame) =>
			requestAnimationFrame(() => resolveFrame()),
		)
		const finite = document
			.getAnimations()
			.filter(
				(animation) =>
					animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY,
			)
		await Promise.all(
			finite.map((animation) => animation.finished.catch(() => {})),
		)
		await new Promise<void>((resolveFrame) =>
			requestAnimationFrame(() => resolveFrame()),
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

async function selectThemeViaToggle(
	page: Page,
	toggleTestId: string,
	target: 'winter' | 'sunset' | 'black',
) {
	const root = page.locator('html')
	const toggle = page.locator(`[data-testid="${toggleTestId}"]`)
	await expect(toggle).toBeVisible()
	for (let i = 0; i < 4; i++) {
		const current = await root.getAttribute('data-theme')
		if (current === target) {
			return
		}
		await toggle.click()
	}
	await expect(root).toHaveAttribute('data-theme', target)
}

async function fillRemoteConnectCredentials(
	page: Page,
	authCode: string,
	signalingUrl: string,
) {
	await page.locator('[data-testid="pwa-auth-code-input"]').fill(authCode)
	const details = page.locator('[data-testid="pwa-advanced-settings"]')
	const isOpen = await details.evaluate(
		(el) => (el as HTMLDetailsElement).open,
	)
	if (!isOpen) {
		await page.locator('[data-testid="pwa-advanced-summary"]').click()
		await expect(details).toHaveAttribute('open', '')
	}
	await page
		.locator('[data-testid="pwa-signaling-url-input"]')
		.fill(signalingUrl)
}

test.describe('Hosted Vite PWA & WebRTC P2P E2E', () => {
	test('real WebRTC P2P live sync, mutations, Decisions media + HTTP 206 Range streaming, and SW bypass', async ({
		page,
	}) => {
		const SEEDED_TASK_ID = '261217-p2p-seeded-task'
		const pageErrors: string[] = []
		page.on('pageerror', (err) => pageErrors.push(err.message))

		let relay: SignalRelayInstance | undefined
		let daemon: P2PDaemonInstance | undefined
		let pwaServer: PwaStaticServerInstance | undefined

		try {
			relay = await startSignalRelay()
			daemon = await startP2PDaemon({
				signalingUrl: relay.url,
				seed: (dir) => {
					const taskPath = join(
						dir,
						'.jokateko',
						'tasks',
						`${SEEDED_TASK_ID}.md`,
					)
					writeFileSync(
						taskPath,
						`+++
id = "${SEEDED_TASK_ID}"
title = "Seeded P2P Kanban Task"
status = "in_progress"
priority = "high"
tags = ["api", "testing"]
summary = "Initial task visible over WebRTC P2P"
+++

## Acceptance Criteria
- [ ] Syncs over WebRTC DataChannel
`,
						'utf8',
					)

					const assetsDir = join(dir, 'assets')
					mkdirSync(assetsDir, { recursive: true })
					writeFileSync(
						join(assetsDir, 'question-mockup.webp'),
						SAMPLE_WEBP_BYTES,
					)
					writeFileSync(
						join(assetsDir, 'option-a-loop.webm'),
						SAMPLE_WEBM_BYTES,
					)
				},
			})
			pwaServer = await startPwaStaticServer(PWA_DIST_DIR)

			// Seed a pending Decision with real WebP image + WebM video via MCP
			const decision = await callMcpTool<DecisionDetailPayload>(
				daemon.url,
				'ask_decision',
				{
					title: 'Approve P2P Media Streaming Architecture',
					summary: 'Verify image and HTTP 206 video Range streaming over WebRTC.',
					question:
						'Inspect the attached **mockup** and **preview clip** over P2P before approving.',
					media: [
						{
							path: 'assets/question-mockup.webp',
							alt: 'P2P architecture mockup image',
						},
					],
					selection_mode: 'single',
					priority: 'high',
					tags: ['frontend', 'ui'],
					asked_by: 'e2e-agent',
					tasks: [SEEDED_TASK_ID],
					options: [
						{
							id: 'opt-loop',
							label: 'Stream via SW MessageChannel',
							recommended: true,
							description: 'Use Service Worker 206 Range streaming over media DataChannel.',
							media: [
								{
									path: 'assets/option-a-loop.webm',
									alt: 'P2P video range streaming clip',
									play_type: 'autoplay-loop',
								},
							],
						},
						{
							id: 'opt-buffer',
							label: 'Download Full Blob Upfront',
							description: 'Buffer entire file before playback.',
						},
					],
				},
			)
			expect(decision.id).toBeTruthy()
			const questionImageId = decision.question_media?.[0]?.id ?? ''
			const optionVideoId = decision.options?.[0]?.media?.[0]?.id ?? ''
			expect(questionImageId).toBeTruthy()
			expect(optionVideoId).toBeTruthy()

			// 1. Open hosted PWA homepage & verify 4-band structure, meta description, links, and feature tabs
			await page.setViewportSize({ width: 1280, height: 800 })
			await page.goto(pwaServer.url)
			await expect(page.locator('[data-testid="pwa-landing"]')).toBeVisible()

			const metaDesc = await page.evaluate(() =>
				document
					.querySelector('meta[name="description"]')
					?.getAttribute('content'),
			)
			expect(metaDesc).toBe(
				'A local, Markdown-driven Kanban board for developers and their AI agents.',
			)
			expect(metaDesc?.toLowerCase()).not.toContain('pwa')

			// Band 1: Hero has zero "PWA" mention, demo link, and install snippet
			const heroBand = page.locator('[data-testid="pwa-hero-band"]')
			await expect(heroBand).toBeVisible()
			expect((await heroBand.textContent()) ?? '').not.toMatch(/\bpwa\b/i)

			const demoLink = page.locator('[data-testid="pwa-demo-link"]')
			await expect(demoLink).toBeVisible()
			await expect(demoLink).toHaveAttribute('href', '/jokateko/')
			await expect(
				page.locator('[data-testid="pwa-copy-install-cmd"]'),
			).toBeVisible()

			// Top nav & footer links point to Live Demo and GitHub; Remote Connect label is used
			await expect(
				page.locator('[data-testid="pwa-open-pair-modal"]'),
			).toContainText('Remote Connect')
			await expect(
				page.locator('[data-testid="pwa-nav-demo-link"]'),
			).toHaveAttribute('href', '/jokateko/')
			await expect(
				page.locator('[data-testid="pwa-nav-github"]'),
			).toHaveAttribute('href', 'https://github.com/RJuho/jokateko')
			await expect(
				page.locator('[data-testid="pwa-footer-demo-link"]'),
			).toHaveAttribute('href', '/jokateko/')
			await expect(
				page.locator('[data-testid="pwa-footer-github"]'),
			).toHaveAttribute('href', 'https://github.com/RJuho/jokateko')

			// Band 2: Feature tabs switch panels cleanly, keep constant section height, and have single 1px hairlines
			const featureIds = [
				'tasks',
				'calendar',
				'decisions',
				'strategies',
				'glossary',
			] as const
			const featuresBand = page.locator('[data-testid="pwa-features-band"]')
			const tabHeights: number[] = []
			for (const id of featureIds) {
				const tab = page.locator(`[data-testid="feature-tab-${id}"]`)
				await tab.click()
				await expect(tab).toHaveAttribute('aria-selected', 'true')
				await expect(
					page.locator(`[data-testid="feature-panel-${id}"]`),
				).toBeVisible()
				for (const other of featureIds) {
					if (other !== id) {
						await expect(
							page.locator(`[data-testid="feature-panel-${other}"]`),
						).toBeHidden()
					}
				}
				const box = await featuresBand.boundingBox()
				expect(box).not.toBeNull()
				tabHeights.push(box!.height)
			}
			for (const h of tabHeights) {
				expect(Math.abs(h - tabHeights[0])).toBeLessThanOrEqual(1)
			}

			// Verify keyboard arrow navigation wraps back to Tasks from Glossary
			await page.locator('[data-testid="feature-tab-glossary"]').focus()
			await page.keyboard.press('ArrowDown')
			await expect(
				page.locator('[data-testid="feature-tab-tasks"]'),
			).toHaveAttribute('aria-selected', 'true')
			await expect(
				page.locator('[data-testid="feature-panel-tasks"]'),
			).toBeVisible()

			// Verify stacked desktop tabs use single 1px hairline separators (no double borders)
			const tabBorders = await page.evaluate((ids) => {
				return ids.map((id) => {
					const el = document.querySelector(`[data-testid="feature-tab-${id}"]`)
					if (!el) return null
					const cs = getComputedStyle(el)
					return {
						id,
						top: cs.borderTopWidth,
						bottom: cs.borderBottomWidth,
					}
				})
			}, [...featureIds])
			expect(tabBorders).toEqual([
				{ id: 'tasks', top: '0px', bottom: '0px' },
				{ id: 'calendar', top: '1px', bottom: '0px' },
				{ id: 'decisions', top: '1px', bottom: '0px' },
				{ id: 'strategies', top: '1px', bottom: '0px' },
				{ id: 'glossary', top: '1px', bottom: '0px' },
			])

			// Band 3: Remote Access & PWA Remote Connect CTA is visible
			const remoteConnectSectionBtn = page.locator(
				'[data-testid="pwa-open-pair-section-btn"]',
			)
			await expect(remoteConnectSectionBtn).toBeVisible()
			await expect(remoteConnectSectionBtn).toContainText('Remote Connect')

			// 2. Verify Service Worker registers cleanly & bypasses /install.sh and /jokateko/*
			await waitForServiceWorkerControl(page)

			const bypassResults = await page.evaluate(async () => {
				const installResp = await fetch('/install.sh')
				const installText = await installResp.text()
				const demoResp = await fetch('/jokateko/index.html')
				const demoText = await demoResp.text()
				return {
					installStatus: installResp.status,
					installText,
					demoStatus: demoResp.status,
					demoText,
				}
			})
			expect(bypassResults.installStatus).toBe(200)
			expect(bypassResults.installText).toBe('#!/bin/sh\necho ok\n')
			expect(bypassResults.demoStatus).toBe(200)
			expect(bypassResults.demoText).toBe('<html><body>demo-board</body></html>')

			// 3. Retrieve 43-char auth code from local daemon, open Remote Connect modal, and connect via PWA form
			const statusRes = await fetch(`${daemon.url}/api/local/p2p/status`)
			expect(statusRes.status).toBe(200)
			const p2pStatus = (await statusRes.json()) as LocalP2PStatusPayload
			expect(p2pStatus.enabled).toBe(true)
			expect(p2pStatus.auth_code?.length).toBeGreaterThanOrEqual(32)

			await page.locator('[data-testid="pwa-open-pair-modal"]').click()
			const pairModal = page.locator('[data-testid="pwa-pair-modal"]')
			await expect(pairModal).toBeVisible()
			await expect(pairModal).toContainText('Remote Connect')

			// Verify manual SDP Offer/Answer UI is absent and Advanced settings start collapsed
			await expect(
				page.locator('[data-testid="pwa-manual-sdp-toggle"]'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="pwa-manual-offer-btn"]'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="pwa-manual-answer-input"]'),
			).toHaveCount(0)
			await expect(
				page.locator('[data-testid="pwa-advanced-settings"]'),
			).not.toHaveAttribute('open', '')

			await fillRemoteConnectCredentials(page, p2pStatus.auth_code!, relay.url)
			await page.locator('[data-testid="pwa-connect-submit"]').click()

			// 4. Verify live P2P mode indicator and seeded Kanban task render
			const modeIndicator = page.locator('[data-testid="mode-indicator-live"]')
			await expect(modeIndicator).toBeVisible({ timeout: 15_000 })
			await expect(modeIndicator).toHaveAttribute('data-transport', 'p2p')
			await expect(modeIndicator).toHaveAttribute(
				'data-connection',
				'connected',
			)
			await expect(
				page.locator(`[data-testid="task-card-${SEEDED_TASK_ID}"]`),
			).toBeVisible()

			// 5. Mutation from PWA -> persists to local daemon
			await page.locator('[data-testid="add-task-backlog"]').click()
			await expect(
				page.locator('[data-testid="create-task-modal"]'),
			).toBeVisible()
			await page
				.locator('[data-testid="task-create-title-input"]')
				.fill('Task Created Over WebRTC P2P')
			await page
				.locator('[data-testid="task-create-summary-input"]')
				.fill('Persisted to local daemon via P2P rpc DataChannel')
			await page.locator('[data-testid="create-task-submit-button"]').click()
			await expect(
				page.locator('[data-testid="create-task-modal"]'),
			).not.toBeVisible()

			// Verify task persisted on local daemon REST API
			const tasksResp = await fetch(`${daemon.url}/api/tasks`)
			expect(tasksResp.status).toBe(200)
			const daemonTasks = (await tasksResp.json()) as Array<{
				id: string
				title: string
				status: string
			}>
			const pwaCreatedTask = daemonTasks.find(
				(t) => t.title === 'Task Created Over WebRTC P2P',
			)
			expect(pwaCreatedTask).toBeDefined()
			expect(pwaCreatedTask?.status).toBe('backlog')
			await expect(
				page.locator(`[data-testid="task-card-${pwaCreatedTask!.id}"]`),
			).toBeVisible()

			// 6. Live sync from local daemon -> appears live in PWA over WebRTC rpc events
			const daemonCreatedResp = await fetch(`${daemon.url}/api/tasks`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					title: 'Task Pushed Live From Local Daemon',
					summary: 'Should appear in PWA over WebRTC event stream',
					status: 'ready',
					priority: 'medium',
					tags: ['backend'],
				}),
			})
			expect(daemonCreatedResp.status).toBe(201)
			const daemonCreatedTask = (await daemonCreatedResp.json()) as {
				id: string
			}
			await expect(
				page.locator(`[data-testid="task-card-${daemonCreatedTask.id}"]`),
			).toBeVisible({ timeout: 10_000 })

			// 7. Decision media & HTTP 206 video Range streaming over SW /__p2p/media/{id}
			await page.evaluate((id) => {
				window.location.hash = `#decision/${id}`
			}, decision.id)
			await expect(
				page.locator(`[data-testid="decision-detail-${decision.id}"]`),
			).toBeVisible({ timeout: 10_000 })

			// Verify question image loads through /__p2p/media/{imgId} with naturalWidth > 0
			const questionThumb = page.locator(
				'[data-testid="decision-question-media"] [data-testid="media-image-thumb"]',
			)
			await expect(questionThumb).toBeVisible()
			await page.waitForFunction(
				(imgId) => {
					const thumb = document.querySelector(
						'[data-testid="decision-question-media"] [data-testid="media-image-thumb"] img',
					) as HTMLImageElement | null
					return Boolean(
						thumb
							&& thumb.getAttribute('src')?.includes(`/__p2p/media/${imgId}`)
							&& thumb.complete
							&& thumb.naturalWidth > 0,
					)
				},
				questionImageId,
				{ timeout: 10_000 },
			)

			// Verify Range: bytes=0-63 fetch to /__p2p/media/{videoId} returns 206 + exact bytes
			const rangeResult = await page.evaluate(async (vidId) => {
				const resp = await fetch(`/__p2p/media/${encodeURIComponent(vidId)}`, {
					headers: { Range: 'bytes=0-63' },
				})
				const bytes = Array.from(new Uint8Array(await resp.arrayBuffer()))
				return {
					status: resp.status,
					contentRange: resp.headers.get('content-range'),
					contentType: resp.headers.get('content-type'),
					acceptRanges: resp.headers.get('accept-ranges'),
					bytes,
				}
			}, optionVideoId)

			expect(rangeResult.status).toBe(206)
			expect(rangeResult.contentRange).toBe(
				`bytes 0-63/${SAMPLE_WEBM_BYTES.length}`,
			)
			expect(rangeResult.contentType).toBe('video/webm')
			expect(rangeResult.acceptRanges).toBe('bytes')
			expect(rangeResult.bytes.length).toBe(64)
			expect(
				Buffer.from(rangeResult.bytes).equals(SAMPLE_WEBM_BYTES.subarray(0, 64)),
			).toBe(true)

			// 8. Answer Decision from PWA UI and verify daemon records status === 'answered'
			await page
				.locator('[data-testid="decision-option-input-opt-loop"]')
				.check()
			await page
				.locator('[data-testid="decision-comment-input"]')
				.fill('Approved over WebRTC P2P E2E test.')
			await page.locator('[data-testid="decision-submit-answer"]').click()

			await expect(
				page.locator('[data-testid="decision-detail-status"]'),
			).toHaveText('Answered', { timeout: 10_000 })

			const daemonDecResp = await fetch(
				`${daemon.url}/api/decisions/${decision.id}`,
			)
			expect(daemonDecResp.status).toBe(200)
			const daemonDec = (await daemonDecResp.json()) as {
				status: string
				selected_options?: string[]
			}
			expect(daemonDec.status).toBe('answered')
			expect(daemonDec.selected_options).toEqual(['opt-loop'])

			expect(pageErrors).toEqual([])
		} finally {
			await pwaServer?.stop()
			await daemon?.stop()
			await relay?.stop()
		}
	})

	test('local-only credential rotation, trust boundary, and rejection of rotated auth code', async ({
		browser,
	}) => {
		// Allow headroom for the 20s WebRTC handshake timeout when proving the rotated-out code fails over the relay
		test.setTimeout(45_000)

		let relay: SignalRelayInstance | undefined
		let daemon: P2PDaemonInstance | undefined
		let pwaServer: PwaStaticServerInstance | undefined

		const pwaContext = await browser.newContext()
		const localContext = await browser.newContext()
		const pwaPage = await pwaContext.newPage()
		const localPage = await localContext.newPage()

		try {
			relay = await startSignalRelay()
			daemon = await startP2PDaemon({ signalingUrl: relay.url })
			pwaServer = await startPwaStaticServer(PWA_DIST_DIR)

			const initialStatusRes = await fetch(
				`${daemon.url}/api/local/p2p/status`,
			)
			const initialStatus =
				(await initialStatusRes.json()) as LocalP2PStatusPayload
			const oldCode = initialStatus.auth_code!
			expect(oldCode.length).toBeGreaterThanOrEqual(32)

			// Connect PWA over WebRTC P2P
			await pwaPage.goto(pwaServer.url)
			await waitForServiceWorkerControl(pwaPage)
			await pwaPage.locator('[data-testid="pwa-open-pair-modal"]').click()
			await expect(
				pwaPage.locator('[data-testid="pwa-pair-modal"]'),
			).toBeVisible()
			await fillRemoteConnectCredentials(pwaPage, oldCode, relay.url)
			await pwaPage.locator('[data-testid="pwa-connect-submit"]').click()

			const pwaMode = pwaPage.locator('[data-testid="mode-indicator-live"]')
			await expect(pwaMode).toBeVisible({ timeout: 15_000 })
			await expect(pwaMode).toHaveAttribute('data-transport', 'p2p')
			await expect(pwaMode).toHaveAttribute('data-connection', 'connected')

			// Trust boundary: local-p2p-trigger MUST NOT render inside connected PWA
			await expect(
				pwaPage.locator('[data-testid="local-p2p-trigger"]'),
			).toHaveCount(0)

			// Open local embedded HTTP UI and verify local-p2p-trigger IS visible
			await localPage.goto(daemon.url)
			const trigger = localPage.locator('[data-testid="local-p2p-trigger"]')
			await expect(trigger).toBeVisible({ timeout: 10_000 })
			await trigger.click()

			const modal = localPage.locator('[data-testid="local-p2p-modal"]')
			await expect(modal).toBeVisible()
			await expect(
				localPage.locator('[data-testid="p2p-qr-svg"]'),
			).toBeVisible()

			// Masked auth code renders by default
			const codeEl = localPage.locator('[data-testid="p2p-auth-code"]')
			await expect(codeEl).toBeVisible()
			await expect(codeEl).toHaveAttribute('data-revealed', 'false')
			await expect(codeEl).toContainText('•')

			// Connected peer list should show the connected PWA peer
			await expect(
				localPage.locator('[data-testid="p2p-peer-list"]'),
			).toBeVisible()

			// Rotate credentials in local HTTP UI
			await localPage.locator('[data-testid="p2p-rotate-code"]').click()
			await expect(
				localPage.locator('[data-testid="p2p-rotate-confirm-box"]'),
			).toBeVisible()
			await localPage.locator('[data-testid="p2p-rotate-confirm"]').click()

			// Verify peer list clears and a new >= 32-char auth code is active
			await expect(
				localPage.locator('[data-testid="p2p-no-peers"]'),
			).toBeVisible({ timeout: 10_000 })
			await localPage.locator('[data-testid="p2p-toggle-reveal"]').click()
			await expect(codeEl).toHaveAttribute('data-revealed', 'true')
			const newCode = (await codeEl.textContent())?.trim() ?? ''
			expect(newCode.length).toBeGreaterThanOrEqual(32)
			expect(newCode).not.toBe(oldCode)

			// Verify the previously connected PWA session immediately disconnected
			await expect(pwaMode).toHaveAttribute('data-connection', 'disconnected', {
				timeout: 10_000,
			})

			// Disconnect PWA back to landing and prove old rotated-out auth code cannot authenticate over the relay
			await pwaPage.locator('[data-testid="pwa-disconnect-btn"]').click()
			await expect(
				pwaPage.locator('[data-testid="pwa-landing"]'),
			).toBeVisible()

			// Wait until daemon signaling reconnects on the new room
			for (let i = 0; i < 40; i++) {
				const st = (await (
					await fetch(`${daemon.url}/api/local/p2p/status`)
				).json()) as LocalP2PStatusPayload
				if (st.signaling_connected) break
				await new Promise((r) => setTimeout(r, 100))
			}

			await pwaPage.locator('[data-testid="pwa-open-pair-modal"]').click()
			await expect(
				pwaPage.locator('[data-testid="pwa-pair-modal"]'),
			).toBeVisible()

			await fillRemoteConnectCredentials(pwaPage, oldCode, relay.url)
			await pwaPage.locator('[data-testid="pwa-connect-submit"]').click()

			// Rotated-out old auth code must fail to authenticate and must not open the board
			await expect(
				pwaPage.locator('[data-testid="pwa-connect-error"]'),
			).toBeVisible({ timeout: 25_000 })
			await expect(
				pwaPage.locator('[data-testid="mode-indicator-live"]'),
			).toHaveCount(0)
			const postFailStatus = (await (
				await fetch(`${daemon.url}/api/local/p2p/status`)
			).json()) as LocalP2PStatusPayload
			expect(postFailStatus.peers).toEqual([])

			// Verify the NEW rotated auth code connects cleanly over the relay
			await fillRemoteConnectCredentials(pwaPage, newCode, relay.url)
			await pwaPage.locator('[data-testid="pwa-connect-submit"]').click()

			await expect(pwaMode).toBeVisible({ timeout: 15_000 })
			await expect(pwaMode).toHaveAttribute('data-connection', 'connected')
		} finally {
			await pwaContext.close()
			await localContext.close()
			await pwaServer?.stop()
			await daemon?.stop()
			await relay?.stop()
		}
	})

	test('PWA update-by-reload full-width topbar appears on waiting SW and reloads cleanly', async ({
		page,
	}) => {
		let pwaServer: PwaStaticServerInstance | undefined
		try {
			pwaServer = await startPwaStaticServer(PWA_DIST_DIR)
			await page.setViewportSize({ width: 1280, height: 800 })
			await page.goto(pwaServer.url)
			await expect(page.locator('[data-testid="pwa-landing"]')).toBeVisible()
			await waitForServiceWorkerControl(page)

			// Banner is hidden before any update arrives
			await expect(
				page.locator('[data-testid="pwa-update-banner"]'),
			).toHaveCount(0)

			// Serve a byte-changed /sw.js and trigger registration.update()
			pwaServer.setSwVersion(2)
			await page.evaluate(async () => {
				const reg = await navigator.serviceWorker.getRegistration('/')
				if (!reg) throw new Error('Missing service worker registration')
				await reg.update()
			})

			// Full-width topbar must appear with exact prompted-reload copy
			const banner = page.locator('[data-testid="pwa-update-banner"]')
			await expect(banner).toBeVisible({ timeout: 10_000 })
			const reloadBtn = page.locator('[data-testid="pwa-update-reload"]')
			await expect(reloadBtn).toContainText(
				'Update available - Reload to update',
			)

			const box = await banner.boundingBox()
			expect(box).not.toBeNull()
			expect(Math.abs((box?.width ?? 0) - 1280)).toBeLessThanOrEqual(2)

			// Clicking reload triggers SKIP_WAITING and reloads cleanly
			await Promise.all([
				page.waitForEvent('load', { timeout: 10_000 }),
				reloadBtn.click(),
			])

			await expect(page.locator('[data-testid="pwa-landing"]')).toBeVisible()
			await expect(
				page.locator('[data-testid="pwa-update-banner"]'),
			).toHaveCount(0)
		} finally {
			await pwaServer?.stop()
		}
	})

	test('embedded daemon HTTP output is strictly non-PWA (no manifest, no Service Worker)', async ({
		page,
	}) => {
		let relay: SignalRelayInstance | undefined
		let daemon: P2PDaemonInstance | undefined

		try {
			relay = await startSignalRelay()
			daemon = await startP2PDaemon({ signalingUrl: relay.url })

			await page.goto(daemon.url)
			await expect(
				page.locator('[data-testid="mode-indicator-live"]'),
			).toBeVisible()

			await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)
			const swCount = await page.evaluate(async () => {
				if (!('serviceWorker' in navigator)) return 0
				const regs = await navigator.serviceWorker.getRegistrations()
				return regs.length
			})
			expect(swCount).toBe(0)
		} finally {
			await daemon?.stop()
			await relay?.stop()
		}
	})

	test('WCAG 2.0/2.1 A/AA accessibility checks on PWA landing view and local P2P modal across all themes', async ({
		browser,
	}) => {
		let relay: SignalRelayInstance | undefined
		let daemon: P2PDaemonInstance | undefined
		let pwaServer: PwaStaticServerInstance | undefined

		const pwaContext = await browser.newContext()
		const localContext = await browser.newContext()
		const pwaPage = await pwaContext.newPage()
		const localPage = await localContext.newPage()

		try {
			relay = await startSignalRelay()
			daemon = await startP2PDaemon({ signalingUrl: relay.url })
			pwaServer = await startPwaStaticServer(PWA_DIST_DIR)

			// 1. PWA 4-band Landing View AND open PairModal across winter, sunset, black
			await pwaPage.goto(pwaServer.url)
			await expect(
				pwaPage.locator('[data-testid="pwa-landing"]'),
			).toBeVisible()

			for (const theme of ['winter', 'sunset', 'black'] as const) {
				await selectThemeViaToggle(
					pwaPage,
					'pwa-landing-theme-toggle',
					theme,
				)
				await expectNoAxeViolations(pwaPage, `PWA Landing View [${theme}]`)

				await pwaPage.locator('[data-testid="pwa-open-pair-modal"]').click()
				const pairModal = pwaPage.locator('[data-testid="pwa-pair-modal"]')
				await expect(pairModal).toBeVisible()
				await expectNoAxeViolations(pwaPage, `PWA Remote Connect Modal [${theme}]`)

				// Also expand Advanced settings and verify WCAG compliance with inputs visible
				await pwaPage.locator('[data-testid="pwa-advanced-summary"]').click()
				await expect(
					pwaPage.locator('[data-testid="pwa-advanced-settings"]'),
				).toHaveAttribute('open', '')
				await expectNoAxeViolations(
					pwaPage,
					`PWA Remote Connect Modal Advanced [${theme}]`,
				)

				await pwaPage.locator('[data-testid="pwa-pair-modal-close"]').click()
				await expect(pairModal).not.toBeVisible()
			}

			// 2. Local P2P Modal across winter, sunset, black
			await localPage.goto(daemon.url)
			const trigger = localPage.locator('[data-testid="local-p2p-trigger"]')
			await expect(trigger).toBeVisible({ timeout: 10_000 })

			for (const theme of ['winter', 'sunset', 'black'] as const) {
				await selectThemeViaToggle(
					localPage,
					'theme-controller-toggle',
					theme,
				)
				await trigger.click()
				const modal = localPage.locator('[data-testid="local-p2p-modal"]')
				await expect(modal).toBeVisible()
				await expect(
					localPage.locator('[data-testid="p2p-qr-svg"]'),
				).toBeVisible()

				await expectNoAxeViolations(localPage, `Local P2P Modal [${theme}]`)

				await localPage
					.locator('[data-testid="local-p2p-modal-close"]')
					.click()
				await expect(modal).not.toBeVisible()
			}
		} finally {
			await pwaContext.close()
			await localContext.close()
			await pwaServer?.stop()
			await daemon?.stop()
			await relay?.stop()
		}
	})
})
