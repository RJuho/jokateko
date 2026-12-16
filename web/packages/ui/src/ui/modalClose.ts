/**
 * Tracks whether an HTMLDialogElement `close` event originated from a
 * programmatic prop change (`props.open -> false`) vs. user dismissal
 * (Escape key or backdrop light-dismiss).
 *
 * Per the HTML `<dialog>` specification, `dialog.close()` dispatches the
 * `close` event asynchronously in a queued task. Resetting the flag
 * synchronously right after `dialog.close()` causes the queued event to be
 * misclassified as a user dismissal; instead, the flag remains armed until
 * `consumeClose()` processes the event (or the dialog re-opens).
 */
export interface ModalCloseTracker {
	/** Arms programmatic close suppression before calling `dialog.close()`. */
	beginProgrammaticClose(): void
	/** Clears any stale programmatic close state when the dialog opens. */
	notifyOpen(): void
	/**
	 * Consumes a `close` event fired by the dialog.
	 * Returns `true` if `onClose` should be notified (user-initiated close),
	 * or `false` if the close was programmatic or stale (dialog already re-opened).
	 */
	consumeClose(dialogOpen: boolean): boolean
}

export function createModalCloseTracker(): ModalCloseTracker {
	let closingFromProp = false

	return {
		beginProgrammaticClose() {
			closingFromProp = true
		},
		notifyOpen() {
			closingFromProp = false
		},
		consumeClose(dialogOpen: boolean): boolean {
			const wasClosingFromProp = closingFromProp
			closingFromProp = false
			if (dialogOpen) {
				return false
			}
			return !wasClosingFromProp
		},
	}
}
