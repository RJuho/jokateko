import * as v from 'valibot'

export const MIN_AUTH_CODE_LEN = 32
const ROOM_ID_DOMAIN = 'jokateko-p2p-room-v1'
const SIGNAL_KEY_INFO = 'jokateko-p2p-signal-v1'
const AUTH_KEY_INFO = 'jokateko-p2p-auth-v1'
const GCM_NONCE_BYTES = 12
const GCM_TAG_BYTES = 16
const SHA256_BYTES = 32

const encoder = new TextEncoder()

function toBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength)
	copy.set(bytes)
	return copy.buffer
}

function utf8Bytes(str: string): ArrayBuffer {
	return toBuffer(encoder.encode(str))
}

/**
 * Validates that an authentication code is at least 32 printable non-whitespace
 * ASCII characters (0x21..0x7E), matching `internal/p2p.ValidateAuthCode`.
 */
export function validateAuthCode(code: string): boolean {
	if (typeof code !== 'string' || code.length < MIN_AUTH_CODE_LEN) {
		return false
	}
	for (let i = 0; i < code.length; i++) {
		const c = code.charCodeAt(i)
		if (c <= 0x20 || c >= 0x7f) {
			return false
		}
	}
	return true
}

/** Encodes bytes to unpadded base64url (`-`, `_`, no `=`). */
export function encodeBase64Url(bytes: Uint8Array): string {
	let binary = ''
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i])
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Decodes base64url (with or without padding) into bytes. */
export function decodeBase64Url(input: string): Uint8Array {
	const cleaned = input.trim()
	if (!cleaned || !/^[A-Za-z0-9_-]+={0,2}$/.test(cleaned)) {
		throw new Error('Invalid base64url input')
	}
	const std = cleaned.replace(/-/g, '+').replace(/_/g, '/')
	const padLen = (4 - (std.length % 4)) % 4
	const padded = std + '='.repeat(padLen)
	const binary = atob(padded)
	const out = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i)
	}
	return out
}

export function bytesToHex(bytes: Uint8Array): string {
	let hex = ''
	for (let i = 0; i < bytes.length; i++) {
		hex += bytes[i].toString(16).padStart(2, '0')
	}
	return hex
}

/** Generates a cryptographically random unpadded base64url nonce (default 16 bytes). */
export function generateNonce(byteLength = 16): string {
	const buf = new Uint8Array(byteLength)
	crypto.getRandomValues(buf)
	return encodeBase64Url(buf)
}

/**
 * Derives the 64-char lowercase hex blind signaling room ID:
 * `HMAC-SHA256(key = utf8(authCode), data = utf8("jokateko-p2p-room-v1"))`.
 */
export async function deriveRoomId(authCode: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		'raw',
		utf8Bytes(authCode),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	)
	const sig = await crypto.subtle.sign('HMAC', key, utf8Bytes(ROOM_ID_DOMAIN))
	return bytesToHex(new Uint8Array(sig))
}

async function importAuthCodeHkdf(authCode: string): Promise<CryptoKey> {
	if (!validateAuthCode(authCode)) {
		throw new Error(
			'Authentication code must be at least 32 non-whitespace ASCII characters',
		)
	}
	return crypto.subtle.importKey('raw', utf8Bytes(authCode), 'HKDF', false, [
		'deriveKey',
		'deriveBits',
	])
}

/**
 * Derives the 256-bit AES-GCM key used to seal/open signaling envelopes:
 * `HKDF-SHA256(ikm = utf8(authCode), salt = empty, info = "jokateko-p2p-signal-v1")`.
 */
export async function deriveSignalKey(authCode: string): Promise<CryptoKey> {
	const ikm = await importAuthCodeHkdf(authCode)
	return crypto.subtle.deriveKey(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: new ArrayBuffer(0),
			info: utf8Bytes(SIGNAL_KEY_INFO),
		},
		ikm,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt'],
	)
}

/**
 * Derives the 256-bit HMAC-SHA256 key used for DTLS-bound mutual handshake MACs:
 * `HKDF-SHA256(ikm = utf8(authCode), salt = empty, info = "jokateko-p2p-auth-v1")`.
 */
export async function deriveAuthKey(authCode: string): Promise<CryptoKey> {
	const ikm = await importAuthCodeHkdf(authCode)
	const bits = await crypto.subtle.deriveBits(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: new ArrayBuffer(0),
			info: utf8Bytes(AUTH_KEY_INFO),
		},
		ikm,
		256,
	)
	return crypto.subtle.importKey(
		'raw',
		bits,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	)
}

/**
 * Encrypts plaintext using AES-256-GCM with a random 12-byte prepended IV and
 * `roomId` as AAD, returning unpadded base64url (`iv || ciphertext+tag`).
 */
export async function sealSignalEnvelope(
	signalKey: CryptoKey,
	roomId: string,
	plaintext: Uint8Array,
): Promise<string> {
	if (!roomId) {
		throw new Error('Room ID is required')
	}
	const iv = new Uint8Array(GCM_NONCE_BYTES)
	crypto.getRandomValues(iv)
	const encrypted = await crypto.subtle.encrypt(
		{
			name: 'AES-GCM',
			iv: toBuffer(iv),
			additionalData: utf8Bytes(roomId),
		},
		signalKey,
		toBuffer(plaintext),
	)
	const cipherBytes = new Uint8Array(encrypted)
	const combined = new Uint8Array(GCM_NONCE_BYTES + cipherBytes.length)
	combined.set(iv, 0)
	combined.set(cipherBytes, GCM_NONCE_BYTES)
	return encodeBase64Url(combined)
}

/**
 * Decrypts and authenticates an AES-256-GCM signaling envelope bound to `roomId`.
 */
export async function openSignalEnvelope(
	signalKey: CryptoKey,
	roomId: string,
	encoded: string,
): Promise<Uint8Array> {
	if (!roomId || !encoded) {
		throw new Error('Invalid signaling envelope')
	}
	const raw = decodeBase64Url(encoded)
	if (raw.length < GCM_NONCE_BYTES + GCM_TAG_BYTES) {
		throw new Error('Signaling envelope too short')
	}
	const iv = raw.subarray(0, GCM_NONCE_BYTES)
	const ciphertext = raw.subarray(GCM_NONCE_BYTES)
	const plain = await crypto.subtle.decrypt(
		{
			name: 'AES-GCM',
			iv: toBuffer(iv),
			additionalData: utf8Bytes(roomId),
		},
		signalKey,
		toBuffer(ciphertext),
	)
	return new Uint8Array(plain)
}

export const LOCAL_SIGNALING_URL = 'http://localhost:8090'
export const DEFAULT_SIGNALING_URL = 'https://signal.jokateko.dev'

/**
 * Returns the default signaling relay URL for the given hostname (defaults to
 * `window.location.hostname` in a browser):
 * - Loopback hosts (`localhost`, `127.0.0.1`, `::1`, `[::1]`) -> `http://localhost:8090`
 * - All other hosts -> `https://signal.jokateko.dev`
 */
export function defaultSignalingUrl(hostname?: string): string {
	const raw =
		hostname !== undefined
			? hostname
			: typeof window !== 'undefined'
				? window.location.hostname
				: ''
	const host = raw.trim().toLowerCase()
	if (
		host === 'localhost'
		|| host === '127.0.0.1'
		|| host === '::1'
		|| host === '[::1]'
	) {
		return LOCAL_SIGNALING_URL
	}
	return DEFAULT_SIGNALING_URL
}

/**
 * Validates a signaling relay URL matching Go `CFG-013`:
 * - Empty string is allowed (falls back to default signaling relay URL).
 * - `https://` is always allowed.
 * - `http://` is allowed ONLY for loopback hosts (`localhost`, `127.0.0.1`, `[::1]` / `::1`).
 * Returns `null` when valid, or a human-readable error message when invalid.
 */
export function validateSignalingUrl(raw: string): string | null {
	const trimmed = raw.trim()
	if (!trimmed) return null

	let u: URL
	try {
		u = new URL(trimmed)
	} catch {
		return 'Signaling URL is not a valid URL.'
	}
	if (!u.hostname) {
		return 'Signaling URL is not a valid URL.'
	}
	if (u.protocol === 'https:') {
		return null
	}
	if (u.protocol === 'http:') {
		const host = u.hostname.toLowerCase()
		const isLoopback =
			host === 'localhost'
			|| host === '127.0.0.1'
			|| host === '[::1]'
			|| host === '::1'
		if (!isLoopback) {
			return 'Signaling URL may use http:// only for loopback hosts (localhost, 127.0.0.1, [::1]).'
		}
		return null
	}
	return 'Signaling URL must use https:// (or http:// for loopback hosts).'
}

/**
 * Extracts and normalizes the uppercase SHA-256 DTLS fingerprint from an SDP
 * document (`a=fingerprint:sha-256 XX:YY:...`). Fails closed on missing,
 * malformed, non-SHA-256, or conflicting fingerprints, matching
 * `internal/p2p.ExtractDTLSFingerprint`.
 */
export function extractDtlsFingerprint(sdp: string): string {
	let found = ''
	for (const rawLine of sdp.split('\n')) {
		const line = rawLine.trim()
		if (!line.toLowerCase().startsWith('a=fingerprint:')) {
			continue
		}
		const rest = line.slice('a=fingerprint:'.length).trim()
		const spaceIdx = rest.indexOf(' ')
		if (spaceIdx <= 0) {
			throw new Error('Malformed DTLS fingerprint line in SDP')
		}
		const algo = rest.slice(0, spaceIdx).trim().toLowerCase()
		if (algo !== 'sha-256') {
			throw new Error(`Unsupported DTLS fingerprint algorithm: ${algo}`)
		}

		const rawValue = rest.slice(spaceIdx + 1).trim()
		const parts = rawValue.split(':')
		if (parts.length !== SHA256_BYTES) {
			throw new Error('Invalid SHA-256 DTLS fingerprint length')
		}
		const normalizedParts: string[] = []
		for (const part of parts) {
			if (!/^[0-9a-fA-F]{2}$/.test(part)) {
				throw new Error('Invalid hex byte in SHA-256 DTLS fingerprint')
			}
			normalizedParts.push(part.toUpperCase())
		}
		const normalized = normalizedParts.join(':')
		if (found && found !== normalized) {
			throw new Error('Conflicting SHA-256 DTLS fingerprints in SDP')
		}
		found = normalized
	}
	if (!found) {
		throw new Error('Missing SHA-256 DTLS fingerprint in SDP')
	}
	return found
}

async function computeHandshakeMacBytes(
	authKey: CryptoKey,
	role: 'client' | 'daemon',
	localFP: string,
	remoteFP: string,
	clientNonce: string,
	serverNonce: string,
): Promise<Uint8Array> {
	const payload = `${role}|${localFP}|${remoteFP}|${clientNonce}|${serverNonce}`
	const sig = await crypto.subtle.sign('HMAC', authKey, utf8Bytes(payload))
	return new Uint8Array(sig)
}

/**
 * Computes the unpadded base64url DTLS-bound handshake MAC matching
 * `internal/p2p.ComputeHandshakeMAC`.
 */
export async function computeHandshakeMac(
	authKey: CryptoKey,
	role: 'client' | 'daemon',
	localFP: string,
	remoteFP: string,
	clientNonce: string,
	serverNonce: string,
): Promise<string> {
	const mac = await computeHandshakeMacBytes(
		authKey,
		role,
		localFP,
		remoteFP,
		clientNonce,
		serverNonce,
	)
	return encodeBase64Url(mac)
}

/**
 * Verifies a base64url DTLS-bound handshake MAC in constant time.
 */
export async function verifyHandshakeMac(
	authKey: CryptoKey,
	role: 'client' | 'daemon',
	localFP: string,
	remoteFP: string,
	clientNonce: string,
	serverNonce: string,
	providedBase64Url: string,
): Promise<boolean> {
	if (!localFP || !remoteFP || !clientNonce || !serverNonce) {
		return false
	}
	let provided: Uint8Array
	try {
		provided = decodeBase64Url(providedBase64Url)
	} catch {
		return false
	}
	if (provided.length !== SHA256_BYTES) {
		return false
	}
	const expected = await computeHandshakeMacBytes(
		authKey,
		role,
		localFP,
		remoteFP,
		clientNonce,
		serverNonce,
	)
	if (expected.length !== provided.length) {
		return false
	}
	let diff = 0
	for (let i = 0; i < expected.length; i++) {
		diff |= expected[i] ^ provided[i]
	}
	return diff === 0
}

/** Computes lowercase hex SHA-256 digest of binary bytes. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', toBuffer(bytes))
	return bytesToHex(new Uint8Array(digest))
}

const PairPayloadSchema = v.object({
	v: v.literal(1),
	code: v.pipe(
		v.string(),
		v.check(
			validateAuthCode,
			'Authentication code must be at least 32 non-whitespace characters',
		),
	),
	signal: v.optional(v.string(), ''),
	name: v.optional(v.string(), ''),
})

export type PairPayload = v.InferOutput<typeof PairPayloadSchema>

/**
 * Parses a pairing deep-link URL (`https://jokateko.dev/#pair=<b64>`),
 * fragment (`#pair=<b64>`), or raw base64url JSON payload.
 */
export function parsePairInput(input: string): PairPayload | null {
	const trimmed = input.trim()
	if (!trimmed) return null

	let encoded = ''
	const hashIdx = trimmed.indexOf('#pair=')
	if (hashIdx >= 0) {
		encoded = trimmed.slice(hashIdx + '#pair='.length).trim()
	} else if (trimmed.startsWith('pair=')) {
		encoded = trimmed.slice('pair='.length).trim()
	} else {
		encoded = trimmed
	}

	if (!encoded) return null

	try {
		const rawBytes = decodeBase64Url(encoded)
		const json = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown
		const parsed = v.safeParse(PairPayloadSchema, json)
		return parsed.success ? parsed.output : null
	} catch {
		return null
	}
}

const ManualSdpSchema = v.object({
	type: v.picklist(['offer', 'answer']),
	sdp: v.pipe(v.string(), v.nonEmpty()),
})

export type ManualSdp = v.InferOutput<typeof ManualSdpSchema>

/** Encodes an SDP offer or answer to unpadded base64url JSON matching Go `encodeManualSDP`. */
export function encodeManualSdp(desc: ManualSdp): string {
	const raw = encoder.encode(JSON.stringify({ type: desc.type, sdp: desc.sdp }))
	return encodeBase64Url(raw)
}

/** Decodes a manual copy-paste SDP string (base64url or raw JSON) matching Go `decodeManualSDP`. */
export function decodeManualSdp(input: string): ManualSdp {
	const trimmed = input.trim()
	if (!trimmed) {
		throw new Error('Manual SDP payload is empty')
	}
	const rawText = trimmed.startsWith('{')
		? trimmed
		: new TextDecoder().decode(decodeBase64Url(trimmed))
	const parsed = v.safeParse(ManualSdpSchema, JSON.parse(rawText))
	if (!parsed.success) {
		throw new Error('Invalid manual SDP payload')
	}
	return parsed.output
}
