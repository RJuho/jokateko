import { createSignal, onSettled } from 'solid-js'
import { copyToClipboard } from '../utils/clipboard'

export interface ClipboardCopyState {
	/** True while any key is in its temporary copied feedback window. */
	copied: () => boolean
	/** Active copied key during the feedback window, or null. */
	copiedKey: () => string | null
	/** True while the given key is in its temporary copied feedback window. */
	isCopied: (key: string) => boolean
	/** Copies text to the clipboard and starts the feedback timer on success. */
	copy: (text: string, key?: string) => Promise<boolean>
	/** Clears the copied feedback state and cancels any pending timer. */
	reset: () => void
}

/**
 * Store-free Solid 2.0 primitive that manages clipboard copy actions with
 * timed "copied" feedback and automatic timer cleanup on owner disposal.
 */
export function createClipboardCopy(
	durationMs: number | (() => number | undefined) = 1500,
): ClipboardCopyState {
	const [copiedKey, setCopiedKey] = createSignal<string | null>(null)
	let timer: ReturnType<typeof setTimeout> | null = null
	let disposed = false

	function clearTimer() {
		if (timer !== null) {
			clearTimeout(timer)
			timer = null
		}
	}

	function reset() {
		clearTimer()
		setCopiedKey(null)
	}

	onSettled(() => {
		return () => {
			disposed = true
			clearTimer()
		}
	})

	async function copy(text: string, key = 'default'): Promise<boolean> {
		const ok = await copyToClipboard(text)
		if (ok && !disposed) {
			clearTimer()
			setCopiedKey(key)
			const delay =
				(typeof durationMs === 'function' ? durationMs() : durationMs) ?? 1500
			timer = setTimeout(() => {
				timer = null
				if (!disposed) {
					setCopiedKey(null)
				}
			}, delay)
		}
		return ok
	}

	return {
		copied: () => copiedKey() !== null,
		copiedKey,
		isCopied: (key: string) => copiedKey() === key,
		copy,
		reset,
	}
}
