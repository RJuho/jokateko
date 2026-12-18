import { assertValidMediaId } from '@jokateko/ui/media-id'

const BYPASS_PATTERNS: readonly RegExp[] = [
	/^\/install\.sh$/,
	/^\/jokateko(\/|$)/,
]

const MEDIA_PROXY_PREFIX = '/__p2p/media/'

const ALLOWED_MEDIA_MIMES = new Set([
	'image/png',
	'image/jpeg',
	'image/webp',
	'image/gif',
	'video/mp4',
	'video/webm',
])

const NOTIFICATION_URL_RE = /^\/#(?:decisions|decision\/[a-z0-9-]+)$/i

export interface ParsedByteRange {
	hasRange: boolean
	start: number
	end: number
	valid: boolean
}

/**
 * Returns true for paths on jokateko.dev that the Service Worker must NEVER
 * intercept or serve with the PWA navigation fallback (`/install.sh`, `/jokateko/`).
 */
export function shouldBypassServiceWorker(pathname: string): boolean {
	for (const pattern of BYPASS_PATTERNS) {
		if (pattern.test(pathname)) {
			return true
		}
	}
	return false
}

/**
 * Extracts and validates the media ID from a `/__p2p/media/<id>` pathname.
 * Returns null if the path does not match or the ID fails strict grammar checks.
 */
export function parseMediaProxyPath(pathname: string): string | null {
	if (!pathname.startsWith(MEDIA_PROXY_PREFIX)) {
		return null
	}
	const raw = pathname.slice(MEDIA_PROXY_PREFIX.length)
	if (!raw || raw.includes('/')) {
		return null
	}
	let decoded: string
	try {
		decoded = decodeURIComponent(raw)
	} catch {
		return null
	}
	try {
		return assertValidMediaId(decoded)
	} catch {
		return null
	}
}

/**
 * Parses an HTTP `Range` header (`bytes=start-end` or `bytes=start-`) for
 * P2P media streaming. Open-ended requests return `end = -1`.
 */
export function parseByteRange(header: string | null): ParsedByteRange {
	if (!header || header.trim() === '') {
		return { hasRange: false, start: 0, end: -1, valid: true }
	}
	const match = /^bytes=(\d+)-(\d*)$/.exec(header.trim())
	if (!match) {
		return { hasRange: true, start: 0, end: -1, valid: false }
	}
	const start = Number(match[1])
	if (!Number.isSafeInteger(start) || start < 0) {
		return { hasRange: true, start: 0, end: -1, valid: false }
	}
	if (match[2] === '') {
		return { hasRange: true, start, end: -1, valid: true }
	}
	const end = Number(match[2])
	if (!Number.isSafeInteger(end) || end < start) {
		return { hasRange: true, start: 0, end: -1, valid: false }
	}
	return { hasRange: true, start, end, valid: true }
}

/**
 * Enforces a strict allowlist of safe media MIME types for `/__p2p/media/*`.
 * Any unknown, empty, parameterized, or active-content MIME (e.g. `text/html`,
 * `image/svg+xml`) falls back to `application/octet-stream`.
 */
export function sanitizeMediaMime(mime: string | undefined | null): string {
	if (typeof mime !== 'string') {
		return 'application/octet-stream'
	}
	const normalized = mime.trim().toLowerCase()
	return ALLOWED_MEDIA_MIMES.has(normalized)
		? normalized
		: 'application/octet-stream'
}

/**
 * Validates a notification click target URL so only same-origin hash routes
 * for decisions are accepted (rejecting protocol-relative `//evil.com` etc.).
 */
export function sanitizeNotificationUrl(raw: unknown): string {
	if (typeof raw === 'string' && NOTIFICATION_URL_RE.test(raw)) {
		return raw
	}
	return '/#decisions'
}
