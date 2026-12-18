/// <reference lib="webworker" />

import {
	parseByteRange,
	parseMediaProxyPath,
	sanitizeMediaMime,
	sanitizeNotificationUrl,
	shouldBypassServiceWorker,
} from './swRoutes'

interface PrecacheEntry {
	url: string
	revision?: string | null
}

declare const self: ServiceWorkerGlobalScope & {
	__WB_MANIFEST: Array<string | PrecacheEntry>
}

const PRECACHE_ENTRIES = (self.__WB_MANIFEST ?? []).map((entry) =>
	typeof entry === 'string'
		? { url: entry, revision: null }
		: { url: entry.url, revision: entry.revision ?? null },
)

const CACHE_PREFIX = 'jokateko-pwa-'
const CACHE_SIGNATURE = PRECACHE_ENTRIES.map(
	(e) => `${e.url}@${e.revision ?? ''}`,
).join('|')

function simpleHash(input: string): string {
	let h = 2166136261
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i)
		h = Math.imul(h, 16777619)
	}
	return (h >>> 0).toString(36)
}

const ACTIVE_CACHE = `${CACHE_PREFIX}${simpleHash(CACHE_SIGNATURE || 'dev')}`
const MEDIA_META_TIMEOUT_MS = 15_000
const MEDIA_SECURITY_HEADERS: Record<string, string> = {
	'Cache-Control': 'no-store',
	'X-Content-Type-Options': 'nosniff',
	'Content-Security-Policy': "default-src 'none'; sandbox",
}

function normalizeAssetUrl(raw: string): string {
	const u = new URL(raw, self.location.origin)
	return u.pathname
}

// Install: precache the PWA shell ONLY. Never call self.skipWaiting() here
// so user-confirmed reload policy (`registerType: 'prompt'`) is strictly enforced.
self.addEventListener('install', (event) => {
	const urls = Array.from(
		new Set(
			PRECACHE_ENTRIES.map((e) => normalizeAssetUrl(e.url)).filter(
				(pathname) => !shouldBypassServiceWorker(pathname),
			),
		),
	)
	event.waitUntil(caches.open(ACTIVE_CACHE).then((cache) => cache.addAll(urls)))
})

// Activate: prune older precaches and claim clients once the user confirmed reload.
self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((k) => k.startsWith(CACHE_PREFIX) && k !== ACTIVE_CACHE)
						.map((k) => caches.delete(k)),
				),
			)
			.then(() => self.clients.claim()),
	)
})

// Prompted update activation message from the page
self.addEventListener('message', (event) => {
	const data = event.data as { type?: string } | null
	if (data?.type === 'SKIP_WAITING') {
		void self.skipWaiting()
	}
})

interface MediaMetaMessage {
	type: 'meta'
	status: number
	mime?: string
	totalSize: number
	rangeStart: number
	rangeEnd: number
	sha256?: string
	error?: string
}

interface MediaChunkMessage {
	type: 'chunk'
	chunk: ArrayBuffer
}

interface MediaDoneMessage {
	type: 'done'
}

interface MediaErrorMessage {
	type: 'error'
	error: string
}

type MediaPortMessage =
	MediaMetaMessage | MediaChunkMessage | MediaDoneMessage | MediaErrorMessage

async function pickActiveWindowClient(): Promise<WindowClient | null> {
	const clients = await self.clients.matchAll({
		type: 'window',
		includeUncontrolled: false,
	})
	if (clients.length === 0) return null
	const focused = clients.find((c) => c.focused)
	if (focused) return focused
	const visible = clients.find((c) => c.visibilityState === 'visible')
	return visible ?? clients[0]
}

async function handleMediaProxyRequest(
	request: Request,
	mediaId: string,
): Promise<Response> {
	const range = parseByteRange(request.headers.get('range'))
	if (!range.valid) {
		return new Response('Invalid Range header', {
			status: 416,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
				...MEDIA_SECURITY_HEADERS,
			},
		})
	}

	const client = await pickActiveWindowClient()
	if (!client) {
		return new Response('No active P2P client window', {
			status: 503,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
				...MEDIA_SECURITY_HEADERS,
			},
		})
	}

	const channel = new MessageChannel()
	const port = channel.port1

	return new Promise<Response>((resolveResponse) => {
		let settled = false
		let streamController: ReadableStreamDefaultController<Uint8Array> | null =
			null
		let streamClosed = false

		const cleanupPort = () => {
			port.onmessage = null
			port.close()
		}

		const timeout = setTimeout(() => {
			if (!settled) {
				settled = true
				try {
					port.postMessage({ type: 'CANCEL' })
				} catch {
					// ignore
				}
				cleanupPort()
				resolveResponse(
					new Response('P2P media timeout', {
						status: 504,
						headers: {
							'Content-Type': 'text/plain; charset=utf-8',
							...MEDIA_SECURITY_HEADERS,
						},
					}),
				)
			}
		}, MEDIA_META_TIMEOUT_MS)

		port.onmessage = (evt: MessageEvent<MediaPortMessage>) => {
			const msg = evt.data
			if (!msg || typeof msg !== 'object') return

			if (msg.type === 'meta') {
				clearTimeout(timeout)
				if (settled) return
				settled = true

				if (msg.status >= 400) {
					cleanupPort()
					const headers = new Headers({
						'Content-Type': 'text/plain; charset=utf-8',
						...MEDIA_SECURITY_HEADERS,
					})
					if (msg.status === 416 && msg.totalSize >= 0) {
						headers.set('Content-Range', `bytes */${msg.totalSize}`)
					}
					resolveResponse(
						new Response(msg.error || 'Media error', {
							status: msg.status,
							headers,
						}),
					)
					return
				}

				const contentLength = Math.max(0, msg.rangeEnd - msg.rangeStart + 1)
				const headers = new Headers({
					'Content-Type': sanitizeMediaMime(msg.mime),
					'Accept-Ranges': 'bytes',
					'Content-Length': String(contentLength),
					...MEDIA_SECURITY_HEADERS,
				})
				if (msg.status === 206) {
					headers.set(
						'Content-Range',
						`bytes ${msg.rangeStart}-${msg.rangeEnd}/${msg.totalSize}`,
					)
				}

				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						streamController = controller
					},
					cancel() {
						streamClosed = true
						try {
							port.postMessage({ type: 'CANCEL' })
						} catch {
							// ignore
						}
						cleanupPort()
					},
				})

				resolveResponse(
					new Response(stream, {
						status: msg.status === 206 ? 206 : 200,
						headers,
					}),
				)
				return
			}

			if (msg.type === 'chunk') {
				if (
					!streamClosed
					&& streamController
					&& msg.chunk instanceof ArrayBuffer
				) {
					streamController.enqueue(new Uint8Array(msg.chunk))
				}
				return
			}

			if (msg.type === 'done') {
				if (!streamClosed && streamController) {
					streamClosed = true
					streamController.close()
				}
				cleanupPort()
				return
			}

			if (msg.type === 'error') {
				clearTimeout(timeout)
				if (!settled) {
					settled = true
					cleanupPort()
					resolveResponse(
						new Response(msg.error || 'P2P media stream failed', {
							status: 502,
							headers: {
								'Content-Type': 'text/plain; charset=utf-8',
								...MEDIA_SECURITY_HEADERS,
							},
						}),
					)
				} else if (!streamClosed && streamController) {
					streamClosed = true
					streamController.error(new Error(msg.error || 'P2P media error'))
					cleanupPort()
				}
			}
		}

		client.postMessage(
			{
				type: 'P2P_MEDIA_REQUEST',
				mediaId,
				rangeStart: range.start,
				rangeEnd: range.end,
			},
			[channel.port2],
		)
	})
}

async function handleShellFetch(request: Request): Promise<Response> {
	const url = new URL(request.url)

	// Navigation requests: serve cached shell with network-first so updates arrive cleanly
	if (request.mode === 'navigate') {
		try {
			const fresh = await fetch(request)
			if (fresh.ok) {
				return fresh
			}
		} catch {
			// Offline fallback to cached index.html
		}
		const cache = await caches.open(ACTIVE_CACHE)
		const cached =
			(await cache.match('/index.html')) ?? (await cache.match('/'))
		if (cached) return cached
		return fetch(request)
	}

	// Precached static assets: cache-first
	const cache = await caches.open(ACTIVE_CACHE)
	const cached = await cache.match(url.pathname)
	if (cached) {
		return cached
	}
	return fetch(request)
}

self.addEventListener('fetch', (event) => {
	const { request } = event
	if (request.method !== 'GET') return

	const url = new URL(request.url)
	if (url.origin !== self.location.origin) return

	// Hard exclusion: never intercept /install.sh or /jokateko/*
	if (shouldBypassServiceWorker(url.pathname)) {
		return
	}

	const mediaId = parseMediaProxyPath(url.pathname)
	if (mediaId) {
		event.respondWith(handleMediaProxyRequest(request, mediaId))
		return
	}

	event.respondWith(handleShellFetch(request))
})

interface PushDecisionPayload {
	type?: string
	id?: string
	title?: string
	project?: string
}

self.addEventListener('push', (event) => {
	let payload: PushDecisionPayload = {}
	if (event.data) {
		try {
			payload = event.data.json() as PushDecisionPayload
		} catch {
			payload = { title: event.data.text() }
		}
	}

	const decisionId =
		typeof payload.id === 'string' && /^[a-z0-9-]+$/i.test(payload.id)
			? payload.id
			: ''
	const targetHash = decisionId ? `#decision/${decisionId}` : '#decisions'
	const targetUrl = `/${targetHash}`

	event.waitUntil(
		(async () => {
			// Suppress notification if user is already focused on this exact decision
			const windowClients = await self.clients.matchAll({
				type: 'window',
				includeUncontrolled: true,
			})
			if (
				decisionId
				&& windowClients.some((c) => {
					if (!c.focused) return false
					try {
						return new URL(c.url).hash === targetHash
					} catch {
						return false
					}
				})
			) {
				return
			}

			const title =
				(typeof payload.title === 'string' && payload.title.trim())
				|| 'New Decision Waiting'
			const project =
				typeof payload.project === 'string' && payload.project.trim()
					? payload.project.trim()
					: ''
			const body = project
				? `${project} — Decision awaiting your input`
				: 'Decision awaiting your input'

			await self.registration.showNotification(title, {
				body,
				tag: decisionId
					? `jokateko-decision-${decisionId}`
					: 'jokateko-decision',
				icon: '/icon-192.png',
				badge: '/icon-192.png',
				data: { url: targetUrl },
			})
		})(),
	)
})

self.addEventListener('notificationclick', (event) => {
	event.notification.close()
	const data = event.notification.data as { url?: unknown } | null
	const targetUrl = sanitizeNotificationUrl(data?.url)

	event.waitUntil(
		(async () => {
			const windowClients = await self.clients.matchAll({
				type: 'window',
				includeUncontrolled: true,
			})
			const existing = windowClients.find(
				(c) => new URL(c.url).origin === self.location.origin,
			)
			if (existing) {
				await existing.focus()
				existing.postMessage({ type: 'P2P_NAVIGATE', url: targetUrl })
				return
			}
			await self.clients.openWindow(targetUrl)
		})(),
	)
})
