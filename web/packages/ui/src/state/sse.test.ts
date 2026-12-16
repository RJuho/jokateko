import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { flush } from 'solid-js'
import { startSSE, stopSSE } from './sse'
import { decisions, setDecisions } from './store'

type Listener = (e: { data: string }) => void

class FakeEventSource {
	static last: FakeEventSource | null = null
	url: string
	onopen: (() => void) | null = null
	onerror: (() => void) | null = null
	listeners = new Map<string, Listener>()

	constructor(url: string) {
		this.url = url
		FakeEventSource.last = this
	}

	addEventListener(type: string, fn: Listener) {
		this.listeners.set(type, fn)
	}

	emit(type: string, data: unknown) {
		this.listeners.get(type)?.({ data: JSON.stringify(data) })
	}

	close() {}
}

const realEventSource = globalThis.EventSource
const realFetch = globalThis.fetch
let fetched: string[] = []

beforeEach(() => {
	fetched = []
	globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
	globalThis.fetch = (async (input: string) => {
		fetched.push(input)
		return new Response('{}')
	}) as typeof fetch
})

afterEach(() => {
	stopSSE()
	globalThis.EventSource = realEventSource
	globalThis.fetch = realFetch
})

describe('SSE live sync', () => {
	it('re-syncs board and entities on the first open', () => {
		startSSE()
		assert.equal(fetched.length, 0)

		FakeEventSource.last?.onopen?.()

		assert.ok(fetched.includes('/api/board'))
		assert.ok(fetched.includes('/api/milestones'))
		assert.ok(fetched.includes('/api/decisions'))
	})

	it('handles decision.created, decision.updated, and decision.deleted SSE events', () => {
		setDecisions([])
		flush()

		startSSE()
		const es = FakeEventSource.last as FakeEventSource

		es.emit('decision.created', {
			id: '261216-sse-dec',
			title: 'SSE Decision',
			status: 'pending',
			priority: 'high',
			summary: 'Live question',
			selection_mode: 'single',
			tags: ['ui'],
		})
		flush()
		assert.equal(decisions().length, 1)
		assert.equal(decisions()[0].status, 'pending')

		es.emit('decision.updated', {
			id: '261216-sse-dec',
			title: 'SSE Decision',
			status: 'answered',
			priority: 'high',
			summary: 'Live question',
			selection_mode: 'single',
			answer: 'Confirmed',
			tags: ['ui'],
		})
		flush()
		assert.equal(decisions().length, 1)
		assert.equal(decisions()[0].status, 'answered')
		assert.equal(decisions()[0].answer, 'Confirmed')

		es.emit('decision.deleted', { id: '261216-sse-dec' })
		flush()
		assert.equal(decisions().length, 0)
	})

	it('coalesces task events into a single milestone refetch', async () => {
		startSSE()
		const es = FakeEventSource.last as FakeEventSource

		es.emit('task.created', { id: 'a' })
		es.emit('task.updated', { id: 'b' })
		es.emit('task.deleted', { id: 'c' })
		await new Promise((resolve) => setTimeout(resolve, 150))

		assert.equal(fetched.filter((u) => u === '/api/milestones').length, 1)
	})
})
