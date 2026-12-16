const MEDIA_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}\.[a-z0-9]{2,5}$/

/**
 * Validates a media identifier against the strict safe grammar shared with
 * internal/media.ValidateID: a single lowercase filename with extension.
 * Rejects empty strings, `.`, `..`, path separators, uppercase, and unsafe characters.
 */
export function assertValidMediaId(mediaId: string): string {
	if (!mediaId || !MEDIA_ID_RE.test(mediaId)) {
		throw new Error(`Invalid media ID: ${JSON.stringify(mediaId)}`)
	}
	return mediaId
}
