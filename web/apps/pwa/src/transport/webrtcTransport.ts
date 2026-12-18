import {
	assertValidMediaId,
	type JokatekoTransport,
	type TransportResponse,
} from '@jokateko/ui'
import { createSignal } from 'solid-js'
import * as v from 'valibot'
import {
	computeHandshakeMac,
	decodeManualSdp,
	deriveAuthKey,
	deriveRoomId,
	deriveSignalKey,
	encodeManualSdp,
	extractDtlsFingerprint,
	generateNonce,
	openSignalEnvelope,
	sealSignalEnvelope,
	sha256Hex,
	validateAuthCode,
	validateSignalingUrl,
	verifyHandshakeMac,
} from './crypto'

export type IceConnectionType = 'direct' | 'relay' | 'unknown'

export interface WebRtcTransportOptions {
	authCode: string
	signalingUrl?: string
	stunServers?: string[]
	deviceName?: string
}

export interface PushSubscriptionInput {
	endpoint: string
	p256dh: string
	auth: string
}

export interface WebRtcTransport extends JokatekoTransport {
	readonly mode: 'p2p'
	connect(signal?: AbortSignal): Promise<{ peerId: string; project: string }>
	createManualOffer(): Promise<string>
	acceptManualAnswer(
		answerInput: string,
	): Promise<{ peerId: string; project: string }>
	connectionType(): IceConnectionType
	peerId(): string
	projectName(): string
	pushVapidKey(): Promise<{ enabled: boolean; publicKey: string }>
	registerPushSubscription(sub: PushSubscriptionInput): Promise<void>
	unregisterPushSubscription(endpoint: string): Promise<void>
	disconnect(): void
}

const DEFAULT_STUN_SERVERS = [
	'stun:stun.l.google.com:19302',
	'stun:stun.cloudflare.com:3478',
]

const CONNECT_TIMEOUT_MS = 20_000
const RPC_TIMEOUT_MS = 30_000
const MANUAL_GATHER_TIMEOUT_MS = 5_000
const RECONNECT_INITIAL_MS = 1_500
const RECONNECT_MAX_MS = 30_000
const MEDIA_HEADER_BYTES = 5
const MEDIA_FLAG_DATA = 0
const MEDIA_FLAG_EOF = 1
const MEDIA_FLAG_ERROR = 2

const RelayEnvelopeSchema = v.object({
	from: v.string(),
	session_id: v.string(),
	payload: v.string(),
})

const SignalMessageSchema = v.object({
	type: v.picklist(['offer', 'answer', 'ice', 'bye']),
	sdp: v.optional(v.string()),
	candidate: v.optional(v.string()),
	sdp_mid: v.optional(v.string()),
	sdp_mline_index: v.optional(v.number()),
})

const RpcFrameSchema = v.looseObject({
	type: v.string(),
	id: v.optional(v.string()),
	server_nonce: v.optional(v.string()),
	mac: v.optional(v.string()),
	peer_id: v.optional(v.string()),
	project: v.optional(v.string()),
	status: v.optional(v.number()),
	headers: v.optional(v.record(v.string(), v.string())),
	body: v.optional(v.string()),
	event: v.optional(v.string()),
	payload: v.optional(v.unknown()),
	error: v.optional(v.string()),
})

const MediaMetaSchema = v.object({
	req_id: v.number(),
	status: v.number(),
	mime: v.optional(v.string(), 'application/octet-stream'),
	total_size: v.optional(v.number(), 0),
	range_start: v.optional(v.number(), 0),
	range_end: v.optional(v.number(), 0),
	sha256: v.optional(v.string(), ''),
	error: v.optional(v.string(), ''),
})

const VapidResponseSchema = v.object({
	enabled: v.boolean(),
	public_key: v.optional(v.string(), ''),
})

function detectDeviceName(): string {
	if (typeof navigator === 'undefined') return 'Jokateko PWA'
	const ua = navigator.userAgent
	let browser = 'Browser'
	if (/Edg\//.test(ua)) browser = 'Edge'
	else if (/Firefox\//.test(ua)) browser = 'Firefox'
	else if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) browser = 'Chrome'
	else if (/Safari\//.test(ua)) browser = 'Safari'

	let os = ''
	if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS'
	else if (/Android/.test(ua)) os = 'Android'
	else if (/Mac OS X/.test(ua)) os = 'macOS'
	else if (/Windows/.test(ua)) os = 'Windows'
	else if (/Linux/.test(ua)) os = 'Linux'

	return os ? `${browser} (${os})` : browser
}

interface PendingRpc {
	resolve: (resp: TransportResponse<unknown>) => void
	reject: (err: Error) => void
	timer: ReturnType<typeof setTimeout>
}

interface PendingMediaTransfer {
	port: MessagePort
	canceled: boolean
	expectedSha256: string
	verifyFullHash: boolean
	bufferedChunks: Uint8Array[]
	metaSent: boolean
	metaPayload: {
		status: number
		mime: string
		totalSize: number
		rangeStart: number
		rangeEnd: number
		sha256: string
	} | null
}

interface Subscriber {
	onEvent: (type: string, payload: unknown) => void
	onStatus: (connected: boolean) => void
	onReconnect: () => void
}

export function createWebRtcTransport(
	options: WebRtcTransportOptions,
): WebRtcTransport {
	const authCode = options.authCode.trim()
	if (!validateAuthCode(authCode)) {
		throw new Error(
			'Authentication code must be at least 32 non-whitespace ASCII characters',
		)
	}
	const signalingBase = (options.signalingUrl ?? '').trim().replace(/\/+$/, '')
	if (signalingBase) {
		const signalError = validateSignalingUrl(signalingBase)
		if (signalError) {
			throw new Error(signalError)
		}
	}
	const stunServers =
		options.stunServers && options.stunServers.length > 0
			? options.stunServers
			: DEFAULT_STUN_SERVERS
	const deviceName = (options.deviceName || detectDeviceName()).slice(0, 64)

	const [connectionType, setConnectionType] =
		createSignal<IceConnectionType>('unknown')
	const [peerId, setPeerId] = createSignal('')
	const [projectName, setProjectName] = createSignal('')

	let pc: RTCPeerConnection | null = null
	let rpcDC: RTCDataChannel | null = null
	let mediaDC: RTCDataChannel | null = null
	let eventSource: EventSource | null = null
	let authenticated = false
	let closed = false
	let authRejected = false
	let manualMode = false
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null
	let reconnectDelay = RECONNECT_INITIAL_MS
	let reqSeq = 0
	let mediaSeq = 0
	let activeSessionId = ''
	let swListenerAttached = false

	const subscribers = new Set<Subscriber>()
	const pendingRpc = new Map<string, PendingRpc>()
	const pendingMedia = new Map<number, PendingMediaTransfer>()

	function notifyStatus(connected: boolean) {
		for (const sub of subscribers) {
			sub.onStatus(connected)
		}
	}

	function notifyReconnect() {
		for (const sub of subscribers) {
			sub.onReconnect()
		}
	}

	function rejectAllPending(reason: string) {
		for (const [id, entry] of pendingRpc) {
			clearTimeout(entry.timer)
			entry.reject(new Error(reason))
			pendingRpc.delete(id)
		}
		for (const [reqId, transfer] of pendingMedia) {
			if (!transfer.canceled) {
				try {
					transfer.port.postMessage({ type: 'error', error: reason })
				} catch {
					// ignore
				}
				transfer.port.close()
			}
			pendingMedia.delete(reqId)
		}
	}

	function teardownConnection() {
		authenticated = false
		if (eventSource) {
			eventSource.close()
			eventSource = null
		}
		if (rpcDC) {
			rpcDC.onopen = null
			rpcDC.onmessage = null
			rpcDC.onclose = null
			rpcDC.onerror = null
			try {
				rpcDC.close()
			} catch {
				// ignore
			}
			rpcDC = null
		}
		if (mediaDC) {
			mediaDC.onopen = null
			mediaDC.onmessage = null
			mediaDC.onclose = null
			mediaDC.onerror = null
			try {
				mediaDC.close()
			} catch {
				// ignore
			}
			mediaDC = null
		}
		if (pc) {
			pc.onicecandidate = null
			pc.onconnectionstatechange = null
			try {
				pc.close()
			} catch {
				// ignore
			}
			pc = null
		}
		setConnectionType('unknown')
		rejectAllPending('WebRTC connection closed')
		notifyStatus(false)
	}

	async function updateIceConnectionType(conn: RTCPeerConnection) {
		try {
			const stats = await conn.getStats()
			let selectedPair: Record<string, unknown> | null = null
			const candidates = new Map<string, Record<string, unknown>>()

			stats.forEach((report) => {
				const rec = report as unknown as Record<string, unknown>
				if (rec.type === 'local-candidate' || rec.type === 'remote-candidate') {
					candidates.set(String(rec.id), rec)
				} else if (
					rec.type === 'candidate-pair'
					&& rec.state === 'succeeded'
					&& (rec.nominated === true || selectedPair === null)
				) {
					selectedPair = rec
				}
			})

			if (!selectedPair) {
				setConnectionType('unknown')
				return
			}
			const pair = selectedPair as Record<string, unknown>
			const local = candidates.get(String(pair.localCandidateId ?? ''))
			const remote = candidates.get(String(pair.remoteCandidateId ?? ''))
			const isRelay =
				local?.candidateType === 'relay' || remote?.candidateType === 'relay'
			setConnectionType(isRelay ? 'relay' : 'direct')
		} catch {
			setConnectionType('unknown')
		}
	}

	function scheduleReconnect() {
		if (closed || authRejected || manualMode || !signalingBase) return
		if (reconnectTimer !== null) return
		const delay = reconnectDelay
		reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS)
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null
			if (closed || authRejected) return
			void establishSignaledConnection()
				.then(() => {
					reconnectDelay = RECONNECT_INITIAL_MS
					notifyStatus(true)
					notifyReconnect()
				})
				.catch(() => {
					scheduleReconnect()
				})
		}, delay)
	}

	function handleMediaMessage(data: string | ArrayBuffer | Blob) {
		if (typeof data === 'string') {
			let raw: unknown
			try {
				raw = JSON.parse(data)
			} catch {
				return
			}
			const parsed = v.safeParse(MediaMetaSchema, raw)
			if (!parsed.success) return
			const meta = parsed.output
			const transfer = pendingMedia.get(meta.req_id)
			if (!transfer) return
			if (transfer.canceled) {
				pendingMedia.delete(meta.req_id)
				return
			}

			if (meta.status >= 400) {
				transfer.port.postMessage({
					type: 'meta',
					status: meta.status,
					mime: meta.mime,
					totalSize: meta.total_size,
					rangeStart: meta.range_start,
					rangeEnd: meta.range_end,
					error: meta.error,
				})
				transfer.port.close()
				pendingMedia.delete(meta.req_id)
				return
			}

			// For full 200 responses with SHA-256, buffer to verify digest before completing.
			// For 206 partial Range responses (e.g. seeking video), stream immediately.
			transfer.expectedSha256 = meta.sha256.toLowerCase()
			transfer.verifyFullHash =
				meta.status === 200 && Boolean(transfer.expectedSha256)
			transfer.metaPayload = {
				status: meta.status,
				mime: meta.mime,
				totalSize: meta.total_size,
				rangeStart: meta.range_start,
				rangeEnd: meta.range_end,
				sha256: meta.sha256,
			}

			if (!transfer.verifyFullHash) {
				transfer.metaSent = true
				transfer.port.postMessage({
					type: 'meta',
					...transfer.metaPayload,
				})
			}
			return
		}

		const handleBinary = (buf: ArrayBuffer) => {
			if (buf.byteLength < MEDIA_HEADER_BYTES) return
			const view = new DataView(buf)
			const reqId = view.getUint32(0, false)
			const flags = view.getUint8(4)
			const transfer = pendingMedia.get(reqId)
			if (!transfer) return

			if (transfer.canceled) {
				if (flags !== MEDIA_FLAG_DATA) {
					pendingMedia.delete(reqId)
				}
				return
			}

			if (flags === MEDIA_FLAG_DATA) {
				const payload = new Uint8Array(buf, MEDIA_HEADER_BYTES)
				if (transfer.verifyFullHash) {
					const copy = new Uint8Array(payload.byteLength)
					copy.set(payload)
					transfer.bufferedChunks.push(copy)
				} else {
					const copy = new Uint8Array(payload.byteLength)
					copy.set(payload)
					transfer.port.postMessage({ type: 'chunk', chunk: copy.buffer }, [
						copy.buffer,
					])
				}
				return
			}

			if (flags === MEDIA_FLAG_EOF) {
				pendingMedia.delete(reqId)
				if (transfer.verifyFullHash) {
					const totalLen = transfer.bufferedChunks.reduce(
						(acc, c) => acc + c.byteLength,
						0,
					)
					const combined = new Uint8Array(totalLen)
					let offset = 0
					for (const c of transfer.bufferedChunks) {
						combined.set(c, offset)
						offset += c.byteLength
					}
					void sha256Hex(combined).then((actual) => {
						if (transfer.canceled) return
						if (actual !== transfer.expectedSha256) {
							transfer.port.postMessage({
								type: 'error',
								error: 'Media SHA-256 verification failed',
							})
							transfer.port.close()
							return
						}
						if (transfer.metaPayload && !transfer.metaSent) {
							transfer.metaSent = true
							transfer.port.postMessage({
								type: 'meta',
								...transfer.metaPayload,
							})
						}
						transfer.port.postMessage(
							{ type: 'chunk', chunk: combined.buffer },
							[combined.buffer],
						)
						transfer.port.postMessage({ type: 'done' })
						transfer.port.close()
					})
				} else {
					transfer.port.postMessage({ type: 'done' })
					transfer.port.close()
				}
				return
			}

			if (flags === MEDIA_FLAG_ERROR) {
				pendingMedia.delete(reqId)
				transfer.port.postMessage({
					type: 'error',
					error: 'Daemon media read error',
				})
				transfer.port.close()
			}
		}

		if (data instanceof ArrayBuffer) {
			handleBinary(data)
		} else if (typeof Blob !== 'undefined' && data instanceof Blob) {
			void data.arrayBuffer().then(handleBinary)
		}
	}

	function handleSwMediaMessage(event: MessageEvent) {
		const msg = event.data as {
			type?: string
			mediaId?: string
			rangeStart?: number
			rangeEnd?: number
		} | null
		if (msg?.type !== 'P2P_MEDIA_REQUEST') return
		const port = event.ports?.[0]
		if (!port) return

		let safeMediaId: string
		try {
			safeMediaId = assertValidMediaId(String(msg.mediaId ?? ''))
		} catch {
			port.postMessage({ type: 'error', error: 'Invalid media ID' })
			port.close()
			return
		}

		if (!authenticated || !mediaDC || mediaDC.readyState !== 'open') {
			port.postMessage({
				type: 'error',
				error: 'P2P media channel unavailable',
			})
			port.close()
			return
		}

		const reqId = ++mediaSeq >>> 0 || 1
		const transfer: PendingMediaTransfer = {
			port,
			canceled: false,
			expectedSha256: '',
			verifyFullHash: false,
			bufferedChunks: [],
			metaSent: false,
			metaPayload: null,
		}
		port.onmessage = (evt: MessageEvent<{ type?: string }>) => {
			if (evt.data?.type === 'CANCEL') {
				transfer.canceled = true
				pendingMedia.delete(reqId)
				port.close()
			}
		}
		pendingMedia.set(reqId, transfer)

		const rangeStart =
			typeof msg.rangeStart === 'number' && msg.rangeStart >= 0
				? msg.rangeStart
				: 0
		const rangeEnd =
			typeof msg.rangeEnd === 'number' && msg.rangeEnd >= rangeStart
				? msg.rangeEnd
				: -1

		try {
			mediaDC.send(
				JSON.stringify({
					req_id: reqId,
					media_id: safeMediaId,
					range_start: rangeStart,
					range_end: rangeEnd,
				}),
			)
		} catch (err) {
			pendingMedia.delete(reqId)
			port.postMessage({
				type: 'error',
				error: err instanceof Error ? err.message : String(err),
			})
			port.close()
		}
	}

	function attachSwBridge() {
		if (
			swListenerAttached
			|| typeof navigator === 'undefined'
			|| !('serviceWorker' in navigator)
		) {
			return
		}
		navigator.serviceWorker.addEventListener('message', handleSwMediaMessage)
		swListenerAttached = true
	}

	function detachSwBridge() {
		if (
			!swListenerAttached
			|| typeof navigator === 'undefined'
			|| !('serviceWorker' in navigator)
		) {
			return
		}
		navigator.serviceWorker.removeEventListener('message', handleSwMediaMessage)
		swListenerAttached = false
	}

	function attachChannelsAndAuth(
		conn: RTCPeerConnection,
		rpc: RTCDataChannel,
		media: RTCDataChannel,
		authKey: CryptoKey,
		abortSignal?: AbortSignal,
	): Promise<{ peerId: string; project: string }> {
		media.binaryType = 'arraybuffer'
		media.onmessage = (ev) => {
			handleMediaMessage(ev.data as string | ArrayBuffer | Blob)
		}

		return new Promise((resolveAuth, rejectAuth) => {
			let settled = false
			let clientNonce = ''
			let serverNonce = ''
			let clientFP = ''
			let daemonFP = ''

			const fail = (err: Error, isAuthRejection = false) => {
				if (isAuthRejection) authRejected = true
				if (!settled) {
					settled = true
					clearTimeout(timer)
					abortSignal?.removeEventListener('abort', onAbort)
					teardownConnection()
					rejectAuth(err)
				}
			}

			const onAbort = () => fail(new Error('Connection aborted'))
			abortSignal?.addEventListener('abort', onAbort, { once: true })

			const timer = setTimeout(() => {
				fail(new Error('Timed out waiting for daemon WebRTC handshake'))
			}, CONNECT_TIMEOUT_MS)

			conn.onconnectionstatechange = () => {
				if (conn !== pc) return
				const st = conn.connectionState
				if (st === 'connected') {
					void updateIceConnectionType(conn)
				} else if (
					st === 'failed'
					|| st === 'closed'
					|| st === 'disconnected'
				) {
					if (!settled) {
						fail(new Error(`WebRTC connection ${st}`))
					} else if (st === 'failed' || st === 'closed') {
						teardownConnection()
						scheduleReconnect()
					} else {
						notifyStatus(false)
					}
				}
			}

			rpc.onclose = () => {
				if (rpc !== rpcDC) return
				if (!settled) {
					fail(new Error('RPC DataChannel closed before authentication'))
				} else {
					teardownConnection()
					scheduleReconnect()
				}
			}

			rpc.onmessage = (ev) => {
				if (typeof ev.data !== 'string') {
					fail(new Error('Invalid binary frame on RPC channel'), true)
					return
				}
				let raw: unknown
				try {
					raw = JSON.parse(ev.data)
				} catch {
					fail(new Error('Malformed JSON frame on RPC channel'), true)
					return
				}
				const parsed = v.safeParse(RpcFrameSchema, raw)
				if (!parsed.success) return
				const frame = parsed.output

				if (!authenticated) {
					if (frame.type === 'auth.challenge' && frame.server_nonce) {
						serverNonce = frame.server_nonce
						clientNonce = generateNonce(16)
						try {
							const localSdp = conn.localDescription?.sdp ?? ''
							const remoteSdp = conn.remoteDescription?.sdp ?? ''
							clientFP = extractDtlsFingerprint(localSdp)
							daemonFP = extractDtlsFingerprint(remoteSdp)
						} catch (err) {
							fail(err instanceof Error ? err : new Error(String(err)), true)
							return
						}
						void computeHandshakeMac(
							authKey,
							'client',
							clientFP,
							daemonFP,
							clientNonce,
							serverNonce,
						)
							.then((mac) => {
								if (rpc.readyState !== 'open') return
								rpc.send(
									JSON.stringify({
										type: 'auth.response',
										client_nonce: clientNonce,
										mac,
										device_name: deviceName,
									}),
								)
							})
							.catch((err) => {
								fail(err instanceof Error ? err : new Error(String(err)), true)
							})
						return
					}

					if (frame.type === 'auth.ok') {
						const providedMac = frame.mac ?? ''
						void verifyHandshakeMac(
							authKey,
							'daemon',
							daemonFP,
							clientFP,
							clientNonce,
							serverNonce,
							providedMac,
						).then((valid) => {
							if (!valid) {
								fail(
									new Error(
										'Daemon mutual authentication MAC verification failed',
									),
									true,
								)
								return
							}
							authenticated = true
							const pid = frame.peer_id ?? ''
							const proj = frame.project ?? ''
							setPeerId(pid)
							setProjectName(proj)
							attachSwBridge()
							void updateIceConnectionType(conn)
							if (!settled) {
								settled = true
								clearTimeout(timer)
								abortSignal?.removeEventListener('abort', onAbort)
								resolveAuth({ peerId: pid, project: proj })
							}
						})
						return
					}

					if (frame.type === 'auth.error') {
						fail(new Error(frame.error || 'Authentication rejected'), true)
						return
					}
					return
				}

				// Authenticated runtime frames
				if (frame.type === 'rpc.response' && frame.id) {
					const pending = pendingRpc.get(frame.id)
					if (!pending) return
					pendingRpc.delete(frame.id)
					clearTimeout(pending.timer)

					const status = frame.status ?? 200
					const ok = status >= 200 && status < 300
					let parsedBody: unknown = {}
					const bodyText = frame.body ?? ''
					if (status !== 204 && bodyText.trim() !== '') {
						try {
							parsedBody = JSON.parse(bodyText)
						} catch {
							parsedBody = bodyText
						}
					}
					pending.resolve({ ok, status, data: parsedBody })
					return
				}

				if (frame.type === 'event' && frame.event) {
					for (const sub of subscribers) {
						sub.onEvent(frame.event, frame.payload)
					}
				}
			}
		})
	}

	async function postSignalingMessage(
		roomId: string,
		signalKey: CryptoKey,
		sessionId: string,
		msg: Record<string, unknown>,
		abortSignal?: AbortSignal,
	): Promise<void> {
		const plain = new TextEncoder().encode(JSON.stringify(msg))
		const sealed = await sealSignalEnvelope(signalKey, roomId, plain)
		const res = await fetch(`${signalingBase}/v1/rooms/${roomId}/messages`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				from: 'client',
				session_id: sessionId,
				payload: sealed,
			}),
			signal: abortSignal,
		})
		if (!res.ok) {
			throw new Error(`Signaling relay rejected message (HTTP ${res.status})`)
		}
	}

	async function establishSignaledConnection(
		abortSignal?: AbortSignal,
	): Promise<{ peerId: string; project: string }> {
		if (!signalingBase) {
			throw new Error('Signaling URL is required for relay connection')
		}
		teardownConnection()
		authRejected = false
		manualMode = false

		const [roomId, signalKey, authKey] = await Promise.all([
			deriveRoomId(authCode),
			deriveSignalKey(authCode),
			deriveAuthKey(authCode),
		])

		const sessionId = `client-${generateNonce(12)}`
		activeSessionId = sessionId

		const conn = new RTCPeerConnection({
			iceServers: [{ urls: stunServers }],
		})
		pc = conn
		const rpc = conn.createDataChannel('rpc', { ordered: true })
		const media = conn.createDataChannel('media', { ordered: true })
		rpcDC = rpc
		mediaDC = media

		const authPromise = attachChannelsAndAuth(
			conn,
			rpc,
			media,
			authKey,
			abortSignal,
		)

		let remoteDescSet = false
		const pendingRemoteIce: RTCIceCandidateInit[] = []

		// 1. Open SSE subscription to blind signaling relay and wait for `connected`
		const eventsUrl = `${signalingBase}/v1/rooms/${roomId}/events?role=client&session_id=${encodeURIComponent(sessionId)}`
		const es = new EventSource(eventsUrl)
		eventSource = es

		await new Promise<void>((resolveReady, rejectReady) => {
			let readySettled = false
			const t = setTimeout(() => {
				if (!readySettled) {
					readySettled = true
					rejectReady(new Error('Timed out connecting to signaling relay'))
				}
			}, 10_000)

			const onAbort = () => {
				if (!readySettled) {
					readySettled = true
					clearTimeout(t)
					rejectReady(new Error('Signaling aborted'))
				}
			}
			abortSignal?.addEventListener('abort', onAbort, { once: true })

			es.addEventListener('connected', () => {
				if (!readySettled) {
					readySettled = true
					clearTimeout(t)
					abortSignal?.removeEventListener('abort', onAbort)
					resolveReady()
				}
			})

			es.onerror = () => {
				if (!readySettled) {
					readySettled = true
					clearTimeout(t)
					abortSignal?.removeEventListener('abort', onAbort)
					rejectReady(new Error('Failed to connect to signaling relay'))
				}
			}
		})

		es.addEventListener('message', (evt) => {
			if (es !== eventSource) return
			const rawData = (evt as MessageEvent<string>).data
			let parsedRaw: unknown
			try {
				parsedRaw = JSON.parse(rawData)
			} catch {
				return
			}
			const envRes = v.safeParse(RelayEnvelopeSchema, parsedRaw)
			if (!envRes.success) return
			const env = envRes.output
			if (env.from !== 'daemon' || env.session_id !== sessionId) return

			void openSignalEnvelope(signalKey, roomId, env.payload)
				.then(async (plainBytes) => {
					const json = JSON.parse(
						new TextDecoder().decode(plainBytes),
					) as unknown
					const msgRes = v.safeParse(SignalMessageSchema, json)
					if (!msgRes.success) return
					const sigMsg = msgRes.output
					if (sigMsg.type === 'answer' && sigMsg.sdp) {
						await conn.setRemoteDescription({
							type: 'answer',
							sdp: sigMsg.sdp,
						})
						remoteDescSet = true
						for (const cand of pendingRemoteIce.splice(0)) {
							await conn.addIceCandidate(cand).catch(() => {})
						}
					} else if (sigMsg.type === 'ice' && sigMsg.candidate) {
						const cand: RTCIceCandidateInit = {
							candidate: sigMsg.candidate,
							sdpMid: sigMsg.sdp_mid ?? null,
							sdpMLineIndex: sigMsg.sdp_mline_index ?? null,
						}
						if (!remoteDescSet) {
							pendingRemoteIce.push(cand)
						} else {
							await conn.addIceCandidate(cand).catch(() => {})
						}
					} else if (sigMsg.type === 'bye') {
						teardownConnection()
					}
				})
				.catch(() => {
					// Drop messages that fail AES-GCM authentication
				})
		})

		// 2. Trickle local ICE candidates to daemon
		conn.onicecandidate = (ev) => {
			if (!ev.candidate || conn !== pc) return
			const init = ev.candidate.toJSON()
			if (!init.candidate) return
			void postSignalingMessage(roomId, signalKey, sessionId, {
				type: 'ice',
				candidate: init.candidate,
				sdp_mid: init.sdpMid ?? undefined,
				sdp_mline_index: init.sdpMLineIndex ?? undefined,
			}).catch(() => {})
		}

		// 3. Create offer and send sealed envelope
		const offer = await conn.createOffer()
		await conn.setLocalDescription(offer)
		const localSdp = conn.localDescription?.sdp ?? offer.sdp ?? ''
		await postSignalingMessage(
			roomId,
			signalKey,
			sessionId,
			{ type: 'offer', sdp: localSdp },
			abortSignal,
		)

		const authResult = await authPromise
		// Close signaling EventSource once WebRTC DataChannel is up & authenticated
		if (eventSource === es) {
			es.close()
			eventSource = null
		}
		return authResult
	}

	let manualAuthPromise: Promise<{ peerId: string; project: string }> | null =
		null

	async function createManualOffer(): Promise<string> {
		teardownConnection()
		authRejected = false
		manualMode = true

		const authKey = await deriveAuthKey(authCode)
		const conn = new RTCPeerConnection({
			iceServers: [{ urls: stunServers }],
		})
		pc = conn
		const rpc = conn.createDataChannel('rpc', { ordered: true })
		const media = conn.createDataChannel('media', { ordered: true })
		rpcDC = rpc
		mediaDC = media

		manualAuthPromise = attachChannelsAndAuth(conn, rpc, media, authKey)

		const offer = await conn.createOffer()
		await conn.setLocalDescription(offer)

		// Wait for ICE gathering to finish (bounded timeout)
		if (conn.iceGatheringState !== 'complete') {
			await new Promise<void>((resolveGather) => {
				const timer = setTimeout(() => {
					conn.removeEventListener('icegatheringstatechange', onState)
					resolveGather()
				}, MANUAL_GATHER_TIMEOUT_MS)
				const onState = () => {
					if (conn.iceGatheringState === 'complete') {
						clearTimeout(timer)
						conn.removeEventListener('icegatheringstatechange', onState)
						resolveGather()
					}
				}
				conn.addEventListener('icegatheringstatechange', onState)
			})
		}

		const localDesc = conn.localDescription
		if (!localDesc?.sdp) {
			throw new Error('Failed to build local WebRTC offer')
		}
		return encodeManualSdp({ type: 'offer', sdp: localDesc.sdp })
	}

	async function acceptManualAnswer(
		answerInput: string,
	): Promise<{ peerId: string; project: string }> {
		if (!pc || !manualAuthPromise) {
			throw new Error('Generate a manual offer before pasting an answer')
		}
		const decoded = decodeManualSdp(answerInput)
		if (decoded.type !== 'answer') {
			throw new Error('Expected a manual SDP answer from the daemon')
		}
		await pc.setRemoteDescription({ type: 'answer', sdp: decoded.sdp })
		const res = await manualAuthPromise
		manualAuthPromise = null
		notifyStatus(true)
		return res
	}

	async function request<T = unknown>(
		method: 'GET' | 'POST' | 'PUT' | 'DELETE',
		path: string,
		body?: unknown,
		signal?: AbortSignal,
	): Promise<TransportResponse<T>> {
		if (!authenticated || !rpcDC || rpcDC.readyState !== 'open') {
			throw new Error('WebRTC P2P transport is not connected')
		}
		if (signal?.aborted) {
			throw new Error('Request aborted')
		}

		const id = `rpc-${++reqSeq}`
		const frame: Record<string, unknown> = {
			type: 'rpc.request',
			id,
			method,
			path,
		}
		if (body !== undefined) {
			frame.headers = { 'Content-Type': 'application/json' }
			frame.body = JSON.stringify(body)
		}

		return new Promise<TransportResponse<T>>((resolveReq, rejectReq) => {
			const timer = setTimeout(() => {
				pendingRpc.delete(id)
				rejectReq(new Error(`P2P RPC timeout for ${method} ${path}`))
			}, RPC_TIMEOUT_MS)

			const onAbort = () => {
				clearTimeout(timer)
				pendingRpc.delete(id)
				rejectReq(new Error('Request aborted'))
			}
			signal?.addEventListener('abort', onAbort, { once: true })

			pendingRpc.set(id, {
				resolve: (resp) => {
					signal?.removeEventListener('abort', onAbort)
					resolveReq(resp as TransportResponse<T>)
				},
				reject: (err) => {
					signal?.removeEventListener('abort', onAbort)
					rejectReq(err)
				},
				timer,
			})

			try {
				rpcDC?.send(JSON.stringify(frame))
			} catch (err) {
				clearTimeout(timer)
				signal?.removeEventListener('abort', onAbort)
				pendingRpc.delete(id)
				rejectReq(err instanceof Error ? err : new Error(String(err)))
			}
		})
	}

	return {
		mode: 'p2p',

		async connect(signal?: AbortSignal) {
			const result = await establishSignaledConnection(signal)
			reconnectDelay = RECONNECT_INITIAL_MS
			notifyStatus(true)
			return result
		},

		createManualOffer,
		acceptManualAnswer,
		connectionType,
		peerId,
		projectName,

		request,

		subscribe(onEvent, onStatus, onReconnect) {
			const sub: Subscriber = { onEvent, onStatus, onReconnect }
			subscribers.add(sub)
			onStatus(authenticated)
			if (authenticated) {
				queueMicrotask(() => {
					if (subscribers.has(sub) && authenticated) {
						onReconnect()
					}
				})
			}
			return () => {
				subscribers.delete(sub)
			}
		},

		resolveMediaUrl(mediaId: string): string {
			const safeId = assertValidMediaId(mediaId)
			return `/__p2p/media/${encodeURIComponent(safeId)}`
		},

		async pushVapidKey() {
			const res = await request('GET', '/api/p2p/push/vapid-key')
			if (!res.ok) {
				throw new Error(`Failed to fetch VAPID key (HTTP ${res.status})`)
			}
			const parsed = v.safeParse(VapidResponseSchema, res.data)
			if (!parsed.success) {
				throw new Error('Invalid VAPID key response')
			}
			return {
				enabled: parsed.output.enabled,
				publicKey: parsed.output.public_key,
			}
		},

		async registerPushSubscription(sub: PushSubscriptionInput) {
			const res = await request('POST', '/api/p2p/push/subscribe', sub)
			if (!res.ok) {
				throw new Error(
					`Failed to register push subscription (HTTP ${res.status})`,
				)
			}
		},

		async unregisterPushSubscription(endpoint: string) {
			const res = await request('DELETE', '/api/p2p/push/subscribe', {
				endpoint,
			})
			if (!res.ok) {
				throw new Error(
					`Failed to remove push subscription (HTTP ${res.status})`,
				)
			}
		},

		disconnect() {
			closed = true
			if (reconnectTimer !== null) {
				clearTimeout(reconnectTimer)
				reconnectTimer = null
			}
			if (signalingBase && activeSessionId) {
				// Best-effort bye notification
				void Promise.all([deriveRoomId(authCode), deriveSignalKey(authCode)])
					.then(([roomId, signalKey]) =>
						postSignalingMessage(roomId, signalKey, activeSessionId, {
							type: 'bye',
						}),
					)
					.catch(() => {})
			}
			detachSwBridge()
			teardownConnection()
			subscribers.clear()
		},
	}
}
