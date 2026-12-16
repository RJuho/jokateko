import type { MediaDescriptor } from '../schemas/models'
import { getTransport } from '../transport'

/**
 * Formats a byte count into a compact human-readable string (B, KB, MB, GB).
 */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) {
		return '0 B'
	}
	if (bytes < 1024) {
		return `${Math.round(bytes)} B`
	}
	const units = ['KB', 'MB', 'GB', 'TB']
	let value = bytes / 1024
	let unitIndex = 0
	while (value >= 1024 && unitIndex < units.length - 1) {
		value /= 1024
		unitIndex++
	}
	const formatted =
		value >= 10 ? Math.round(value).toString() : value.toFixed(1)
	return `${formatted} ${units[unitIndex]}`
}

/**
 * Safely checks whether the viewer prefers reduced motion.
 */
export function prefersReducedMotion(): boolean {
	if (
		typeof window === 'undefined'
		|| typeof window.matchMedia !== 'function'
	) {
		return false
	}
	try {
		return window.matchMedia('(prefers-reduced-motion: reduce)').matches
	} catch {
		return false
	}
}

/**
 * Resolves a media descriptor's URL via the active transport when available,
 * returning null if the media is unavailable or its ID fails validation.
 */
export function resolveSafeMediaUrl(
	media: Pick<MediaDescriptor, 'id' | 'available'>,
): string | null {
	if (!media.available) {
		return null
	}
	try {
		return getTransport().resolveMediaUrl(media.id)
	} catch {
		return null
	}
}

/**
 * Extracts fenced ```mermaid ... ``` diagram blocks from raw Markdown text
 * without evaluating or injecting arbitrary HTML.
 */
export function extractMermaidBlocks(markdown: string): string[] {
	if (!markdown) {
		return []
	}
	const blocks: string[] = []
	const fenceRe = /```mermaid[^\n]*\r?\n([\s\S]*?)```/gi
	for (const match of markdown.matchAll(fenceRe)) {
		const code = match[1]?.trim()
		if (code) {
			blocks.push(code)
		}
	}
	return blocks
}
