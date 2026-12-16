import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import {
	createClientTransport,
	createHttpTransport,
	createStaticTransport,
	getTransport,
	type JokatekoTransport,
	resetTransport,
	SSE_EVENT_TYPES,
	setTransport,
} from './index'

type EventListenerFn = (event: { data: string }) => void

class FakeEventSource {
	static instances: FakeEventSource[] = []
	static throwOnConstruct = false
	url: string
	onopen: (() => void) | null = null
	onerror: (() => void) | null = null
	closed = false
	listeners = new Map<string, EventListenerFn[]>()

	constructor(url: string) {
		if (FakeEventSource.throwOnConstruct) {
			throw new Error('EventSource unavailable')
		}
		this.url = url
		FakeEventSource.instances.push(this)
	}

	addEventListener(type: string, fn: EventListenerFn): void {
		const list = this.listeners.get(type) ?? []
		list.push(fn)
		this.listeners.set(type, list)
	}

	emit(type: string, rawData: string): void {
		for (const fn of this.listeners.get(type) ?? []) {
			fn({ data: rawData })
		}
	}

	close(): void {
		this.closed = true
	}
}

const realFetch = globalThis.fetch
const realEventSource = globalThis.EventSource

interface CapturedFetch {
	url: string
	init?: RequestInit
}

let capturedFetches: CapturedFetch[] = []
let nextFetchResponse: () => Response = () =>
	new Response(JSON.stringify({ ok: true }), { status: 200 })

beforeEach(() => {
	capturedFetches = []
	FakeEventSource.instances = []
	FakeEventSource.throwOnConstruct = false
	resetTransport()

	nextFetchResponse = () =>
		new Response(JSON.stringify({ ok: true }), { status: 200 })

	globalThis.fetch = (async (
		input: string | URL | Request,
		init?: RequestInit,
	) => {
		capturedFetches.push({ url: String(input), init })
		return nextFetchResponse()
	}) as typeof fetch

	globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
})

afterEach(() => {
	resetTransport()
	globalThis.fetch = realFetch
	globalThis.EventSource = realEventSource
})

describe('createHttpTransport', () => {
	it('sends GET, POST, PUT, and DELETE requests with proper JSON handling', async () => {
		const transport = createHttpTransport()
		assert.equal(transport.mode, 'live')

		nextFetchResponse = () =>
			new Response(JSON.stringify({ items: [1, 2] }), { status: 200 })
		const getRes = await transport.request<{ items: number[] }>(
			'GET',
			'/api/board',
		)
		assert.deepEqual(getRes, { ok: true, status: 200, data: { items: [1, 2] } })
		assert.equal(capturedFetches[0].url, '/api/board')
		assert.equal(capturedFetches[0].init?.method, 'GET')
		assert.equal(capturedFetches[0].init?.body, undefined)
		assert.equal(capturedFetches[0].init?.headers, undefined)

		nextFetchResponse = () =>
			new Response(JSON.stringify({ id: 't-1' }), { status: 201 })
		const postRes = await transport.request<{ id: string }>(
			'POST',
			'/api/tasks',
			{ title: 'New' },
		)
		assert.deepEqual(postRes, { ok: true, status: 201, data: { id: 't-1' } })
		assert.equal(capturedFetches[1].init?.method, 'POST')
		assert.deepEqual(capturedFetches[1].init?.headers, {
			'Content-Type': 'application/json',
		})
		assert.equal(
			capturedFetches[1].init?.body,
			JSON.stringify({ title: 'New' }),
		)

		nextFetchResponse = () =>
			new Response(JSON.stringify({ status: 'done' }), { status: 200 })
		const putRes = await transport.request('PUT', '/api/tasks/t-1/status', {
			status: 'done',
		})
		assert.equal(putRes.ok, true)
		assert.equal(capturedFetches[2].init?.method, 'PUT')

		nextFetchResponse = () => new Response(null, { status: 204 })
		const deleteRes = await transport.request('DELETE', '/api/tasks/t-1')
		assert.deepEqual(deleteRes, { ok: true, status: 204, data: {} })
		assert.equal(capturedFetches[3].init?.method, 'DELETE')
	})

	it('normalizes baseUrl and falls back to empty object on non-JSON errors', async () => {
		const transport = createHttpTransport('http://127.0.0.1:8080/')
		nextFetchResponse = () =>
			new Response('Internal Server Error', { status: 500 })

		const res = await transport.request('GET', 'api/board')
		assert.equal(capturedFetches[0].url, 'http://127.0.0.1:8080/api/board')
		assert.deepEqual(res, { ok: false, status: 500, data: {} })
	})

	it('handles empty 200/204 responses and throws on malformed JSON for 2xx responses', async () => {
		const transport = createHttpTransport()

		nextFetchResponse = () => new Response(null, { status: 204 })
		assert.deepEqual(await transport.request('DELETE', '/api/tasks/t-1'), {
			ok: true,
			status: 204,
			data: {},
		})

		nextFetchResponse = () => new Response('   ', { status: 200 })
		assert.deepEqual(await transport.request('GET', '/api/empty'), {
			ok: true,
			status: 200,
			data: {},
		})

		nextFetchResponse = () =>
			new Response('<html>not json</html>', { status: 200 })
		await assert.rejects(
			transport.request('PUT', '/api/tasks/t-1', { body: 'draft' }),
			/Invalid JSON response from PUT \/api\/tasks\/t-1 \(HTTP 200\)/,
		)
	})

	it('forwards AbortSignal to fetch', async () => {
		const transport = createHttpTransport()
		const controller = new AbortController()

		await transport.request(
			'GET',
			'/api/licenses',
			undefined,
			controller.signal,
		)
		assert.equal(capturedFetches[0].init?.signal, controller.signal)
	})

	it('subscribes to SSE events, heartbeats, and handles malformed JSON', () => {
		const transport = createHttpTransport('http://127.0.0.1:8080')
		const events: Array<{ type: string; payload: unknown }> = []
		const statuses: boolean[] = []
		let reconnects = 0

		const unsub = transport.subscribe(
			(type, payload) => events.push({ type, payload }),
			(connected) => statuses.push(connected),
			() => {
				reconnects += 1
			},
		)

		assert.equal(FakeEventSource.instances.length, 1)
		const es = FakeEventSource.instances[0]
		assert.equal(es.url, 'http://127.0.0.1:8080/api/events')

		es.onopen?.()
		assert.deepEqual(statuses, [true])
		assert.equal(reconnects, 1)

		es.emit('connected', '{}')
		es.emit('ping', 'null')
		assert.deepEqual(statuses, [true, true, true])

		for (const eventType of SSE_EVENT_TYPES) {
			es.emit(eventType, JSON.stringify({ id: eventType }))
		}
		assert.equal(events.length, SSE_EVENT_TYPES.length)
		assert.deepEqual(events[0], {
			type: 'task.created',
			payload: { id: 'task.created' },
		})

		es.emit('task.updated', '{bad-json')
		assert.deepEqual(events.at(-1), {
			type: 'task.updated',
			payload: undefined,
		})

		unsub()
		assert.equal(es.closed, true)
		assert.equal(statuses.at(-1), false)

		// No callbacks after unsubscribe
		const prevCount = events.length
		es.emit('task.created', JSON.stringify({ id: 'ignored' }))
		assert.equal(events.length, prevCount)
	})

	it('reconnects with exponential backoff after error and resets delay on open', async () => {
		const transport = createHttpTransport('', {
			initialReconnectDelayMs: 15,
			maxReconnectDelayMs: 45,
			reconnectMultiplier: 2,
		})
		const statuses: boolean[] = []
		let reconnects = 0

		const unsub = transport.subscribe(
			() => {},
			(connected) => statuses.push(connected),
			() => {
				reconnects += 1
			},
		)

		try {
			const first = FakeEventSource.instances[0]
			first.onopen?.()
			assert.equal(reconnects, 1)

			// Drop triggers 15ms reconnect
			first.onerror?.()
			assert.equal(first.closed, true)
			assert.equal(statuses.at(-1), false)

			await new Promise((r) => setTimeout(r, 30))
			assert.equal(FakeEventSource.instances.length, 2)

			const second = FakeEventSource.instances[1]
			// Second failure before open uses 30ms delay (backoff grew from 15 -> 30)
			second.onerror?.()
			await new Promise((r) => setTimeout(r, 15))
			assert.equal(FakeEventSource.instances.length, 2)

			await new Promise((r) => setTimeout(r, 30))
			assert.equal(FakeEventSource.instances.length, 3)

			// Re-opening resets backoff and notifies onReconnect
			const third = FakeEventSource.instances[2]
			third.onopen?.()
			assert.equal(reconnects, 2)
			assert.equal(statuses.at(-1), true)
		} finally {
			unsub()
		}
	})

	it('schedules reconnect when EventSource constructor throws and stops on unsubscribe', async () => {
		FakeEventSource.throwOnConstruct = true
		const transport = createHttpTransport('', {
			initialReconnectDelayMs: 20,
		})
		const statuses: boolean[] = []
		const origWarn = console.warn
		console.warn = () => {}

		try {
			const unsub = transport.subscribe(
				() => {},
				(connected) => statuses.push(connected),
				() => {},
			)
			assert.deepEqual(statuses, [false])
			unsub()

			FakeEventSource.throwOnConstruct = false
			await new Promise((r) => setTimeout(r, 40))
			assert.equal(FakeEventSource.instances.length, 0)
		} finally {
			console.warn = origWarn
		}
	})

	it('validates media IDs strictly and resolves read-only media URLs', () => {
		const sameOrigin = createHttpTransport()
		assert.equal(
			sameOrigin.resolveMediaUrl('261216-0123456789abcdef.webp'),
			'/api/media/261216-0123456789abcdef.webp',
		)
		assert.equal(
			sameOrigin.resolveMediaUrl('img-01-final.png'),
			'/api/media/img-01-final.png',
		)

		const remote = createHttpTransport('https://daemon.local/')
		assert.equal(
			remote.resolveMediaUrl('clip-1.mp4'),
			'https://daemon.local/api/media/clip-1.mp4',
		)

		for (const badId of [
			'',
			'.',
			'..',
			'a/b',
			'a\\b',
			'../secret.png',
			'a b.png',
			'UPPER.png',
			'img_01.png',
			'-leading-dash.png',
			'noext',
			'a.x',
			'a.toolongext',
			'two.dots.png',
		]) {
			assert.throws(
				() => sameOrigin.resolveMediaUrl(badId),
				/Invalid media ID/,
				`expected rejection for ${JSON.stringify(badId)}`,
			)
		}

		assert.ok(SSE_EVENT_TYPES.includes('decision.created'))
		assert.ok(SSE_EVENT_TYPES.includes('decision.updated'))
		assert.ok(SSE_EVENT_TYPES.includes('decision.deleted'))
	})
})

describe('transport registry and local transports', () => {
	it('defaults to HttpTransport, allows swapping, and resets cleanly', () => {
		const initial = getTransport()
		assert.equal(initial.mode, 'live')

		const custom: JokatekoTransport = createStaticTransport()
		setTransport(custom)
		assert.equal(getTransport(), custom)
		assert.equal(getTransport().mode, 'static')

		resetTransport()
		const restored = getTransport()
		assert.notEqual(restored, custom)
		assert.equal(restored.mode, 'live')
	})

	it('creates static and client transports with safe no-op subscription and 501 requests', async () => {
		const staticT = createStaticTransport('./assets/media/')
		assert.equal(staticT.mode, 'static')
		const staticRes = await staticT.request('GET', '/api/board')
		assert.equal(staticRes.ok, false)
		assert.equal(staticRes.status, 501)
		assert.equal(
			staticT.resolveMediaUrl('photo-1.png'),
			'./assets/media/photo-1.png',
		)
		for (const badId of [
			'',
			'.',
			'..',
			'a/b',
			'a\\b',
			'Photo.PNG',
			'a_b.png',
		]) {
			assert.throws(() => staticT.resolveMediaUrl(badId), /Invalid media ID/)
		}
		const staticUnsub = staticT.subscribe(
			() => {},
			() => {},
			() => {},
		)
		staticUnsub()

		const clientT = createClientTransport()
		assert.equal(clientT.mode, 'client')
		const clientRes = await clientT.request('POST', '/api/tasks', {})
		assert.equal(clientRes.ok, false)
		assert.equal(clientRes.status, 501)
		assert.equal(clientT.resolveMediaUrl('a.png'), './media/a.png')
		for (const badId of ['', '.', '..', 'a/b', 'a\\b', 'A.png']) {
			assert.throws(() => clientT.resolveMediaUrl(badId), /Invalid media ID/)
		}
	})
})
