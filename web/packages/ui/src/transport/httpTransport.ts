import { assertValidMediaId } from './mediaId'
import type {
	JokatekoTransport,
	MediaUploadHandle,
	TransportResponse,
} from './types'

export const SSE_EVENT_TYPES = [
	'task.created',
	'task.updated',
	'task.deleted',
	'milestone.created',
	'milestone.updated',
	'milestone.deleted',
	'strategy.created',
	'strategy.updated',
	'strategy.deleted',
	'glossary.created',
	'glossary.updated',
	'glossary.deleted',
] as const

export interface HttpTransportOptions {
	eventsPath?: string
	initialReconnectDelayMs?: number
	maxReconnectDelayMs?: number
	reconnectMultiplier?: number
}

const DEFAULT_EVENTS_PATH = '/api/events'
const DEFAULT_INITIAL_RECONNECT_DELAY_MS = 1000
const DEFAULT_MAX_RECONNECT_DELAY_MS = 30_000
const DEFAULT_RECONNECT_MULTIPLIER = 2

export function createHttpTransport(
	baseUrl = '',
	options: HttpTransportOptions = {},
): JokatekoTransport {
	const normalizedBase = baseUrl.replace(/\/+$/, '')
	const eventsPath = options.eventsPath ?? DEFAULT_EVENTS_PATH
	const initialReconnectDelayMs =
		options.initialReconnectDelayMs ?? DEFAULT_INITIAL_RECONNECT_DELAY_MS
	const maxReconnectDelayMs =
		options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS
	const reconnectMultiplier =
		options.reconnectMultiplier ?? DEFAULT_RECONNECT_MULTIPLIER

	function resolveUrl(path: string): string {
		if (!normalizedBase) {
			return path
		}
		return `${normalizedBase}${path.startsWith('/') ? path : `/${path}`}`
	}

	return {
		mode: 'live',

		async request<T = unknown>(
			method: 'GET' | 'POST' | 'PUT' | 'DELETE',
			path: string,
			body?: unknown,
			signal?: AbortSignal,
		): Promise<TransportResponse<T>> {
			const init: RequestInit = { method }
			if (body !== undefined) {
				init.headers = { 'Content-Type': 'application/json' }
				init.body = JSON.stringify(body)
			}
			if (signal !== undefined) {
				init.signal = signal
			}

			const res = await fetch(resolveUrl(path), init)
			const text = await res.text()
			let data: unknown = {}
			if (res.status !== 204 && text.trim() !== '') {
				try {
					data = JSON.parse(text)
				} catch (err) {
					if (res.ok) {
						throw new Error(
							`Invalid JSON response from ${method} ${path} (HTTP ${res.status}): ${
								err instanceof Error ? err.message : String(err)
							}`,
						)
					}
					data = {}
				}
			}

			return {
				ok: res.ok,
				status: res.status,
				data: data as T,
			}
		},

		subscribe(
			onEvent: (type: string, payload: unknown) => void,
			onStatus: (connected: boolean) => void,
			onReconnect: () => void,
		): () => void {
			let eventSource: EventSource | null = null
			let reconnectTimer: ReturnType<typeof setTimeout> | null = null
			let reconnectDelay = initialReconnectDelayMs
			let closed = false

			const scheduleReconnect = () => {
				if (closed || reconnectTimer !== null) {
					return
				}
				const delay = reconnectDelay
				reconnectDelay = Math.min(
					reconnectDelay * reconnectMultiplier,
					maxReconnectDelayMs,
				)
				reconnectTimer = setTimeout(() => {
					reconnectTimer = null
					connect()
				}, delay)
			}

			const connect = () => {
				if (closed) {
					return
				}

				try {
					eventSource = new EventSource(resolveUrl(eventsPath))
				} catch (err) {
					console.warn('Failed to construct EventSource:', err)
					onStatus(false)
					scheduleReconnect()
					return
				}

				eventSource.onopen = () => {
					if (closed) {
						return
					}
					reconnectDelay = initialReconnectDelayMs
					onStatus(true)
					onReconnect()
				}

				eventSource.onerror = () => {
					if (closed) {
						return
					}
					onStatus(false)
					if (eventSource) {
						eventSource.close()
						eventSource = null
					}
					scheduleReconnect()
				}

				eventSource.addEventListener('connected', () => {
					if (!closed) {
						onStatus(true)
					}
				})

				eventSource.addEventListener('ping', () => {
					if (!closed) {
						onStatus(true)
					}
				})

				for (const eventType of SSE_EVENT_TYPES) {
					eventSource.addEventListener(eventType, (event) => {
						if (closed) {
							return
						}
						const raw = (event as MessageEvent<string>).data
						let payload: unknown
						try {
							payload = JSON.parse(raw)
						} catch {
							payload = undefined
						}
						onEvent(eventType, payload)
					})
				}
			}

			connect()

			return () => {
				if (closed) {
					return
				}
				closed = true
				if (reconnectTimer !== null) {
					clearTimeout(reconnectTimer)
					reconnectTimer = null
				}
				if (eventSource) {
					eventSource.close()
					eventSource = null
				}
				onStatus(false)
			}
		},

		resolveMediaUrl(mediaId: string): string {
			const safeId = assertValidMediaId(mediaId)
			return `${normalizedBase}/api/media/${encodeURIComponent(safeId)}`
		},

		uploadMedia(_file: File | Blob, _filename: string): MediaUploadHandle {
			return {
				progress: () => 0,
				abort: () => {},
				done: Promise.reject(new Error('Media upload not yet implemented')),
			}
		},
	}
}
