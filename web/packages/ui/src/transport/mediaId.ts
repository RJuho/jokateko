const MEDIA_ID_RE = /^[a-zA-Z0-9._-]+$/

/**
 * Validates a media identifier as a single safe path segment.
 * Rejects empty strings, `.`, `..`, path separators, and unsafe characters.
 */
export function assertValidMediaId(mediaId: string): string {
	if (
		!mediaId
		|| mediaId === '.'
		|| mediaId === '..'
		|| !MEDIA_ID_RE.test(mediaId)
	) {
		throw new Error(`Invalid media ID: ${JSON.stringify(mediaId)}`)
	}
	return mediaId
}
