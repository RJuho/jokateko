import type { JSX } from '@solidjs/web'
import { createEffect, onSettled } from 'solid-js'
import { createModalCloseTracker } from './modalClose'

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full'
export type ModalClosedBy = 'any' | 'closerequest' | 'none'

export interface ModalProps {
	open: boolean
	onClose: () => void
	onExited?: () => void
	size?: ModalSize
	maximized?: boolean
	mobileSheet?: boolean
	closedBy?: ModalClosedBy
	testId?: string
	boxTestId?: string
	ariaLabelledBy?: string
	ariaLabel?: string
	className?: string
	boxClassName?: string
	children: JSX.Element
}

let cachedDisplayTransition: boolean | undefined

function canTransitionDisplay(): boolean {
	if (cachedDisplayTransition !== undefined) {
		return cachedDisplayTransition
	}
	if (
		typeof window === 'undefined'
		|| !window.CSS?.supports?.('transition-behavior', 'allow-discrete')
		|| !document.body
	) {
		return false
	}
	const probe = document.createElement('div')
	probe.style.cssText =
		'transition: display 1s allow-discrete !important; display: block;'
	document.body.appendChild(probe)
	getComputedStyle(probe).display
	probe.style.display = 'none'
	cachedDisplayTransition = getComputedStyle(probe).display === 'block'
	probe.remove()
	return cachedDisplayTransition
}

function supportsTopLayerExit(): boolean {
	return (
		typeof window !== 'undefined'
		&& Boolean(window.CSS?.supports?.('overlay', 'auto'))
		&& canTransitionDisplay()
	)
}

async function waitForDialogAnimations(
	dialog: HTMLDialogElement,
	maxMs = 260,
): Promise<void> {
	if (typeof dialog.getAnimations !== 'function') {
		return
	}
	const anims = dialog.getAnimations({ subtree: false })
	if (anims.length === 0) {
		return
	}
	await Promise.race([
		Promise.allSettled(anims.map((a) => a.finished)),
		new Promise<void>((resolve) => setTimeout(resolve, maxMs)),
	])
}

function isOutsideRect(e: PointerEvent, el: HTMLElement): boolean {
	const r = el.getBoundingClientRect()
	return (
		e.clientX < r.left
		|| e.clientX > r.right
		|| e.clientY < r.top
		|| e.clientY > r.bottom
	)
}

/**
 * Reusable store-free native modal `<dialog>` wrapper.
 * Uses `showModal()`, `closedby="any"` with a Safari pointerdown/pointerup
 * outside-bounds fallback, top-layer exit animation support across browsers,
 * and restores focus to the opener on close.
 */
export function Modal(props: ModalProps) {
	let dialogEl: HTMLDialogElement | undefined
	let previousFocus: HTMLElement | null = null
	const closeTracker = createModalCloseTracker()
	let closeSeq = 0
	let isOpen = false

	function restoreFocus(dialog?: HTMLDialogElement | null) {
		const prev = previousFocus
		previousFocus = null
		if (!prev?.isConnected) return
		const active = document.activeElement
		// Do not steal focus if another modal/dialog has already taken focus
		if (active && active !== document.body && !dialog?.contains(active)) {
			return
		}
		prev.focus()
	}

	async function closeDialogAnimated(
		dialog: HTMLDialogElement,
		notifyOnClose: boolean,
	) {
		const seq = ++closeSeq
		if (supportsTopLayerExit()) {
			if (dialog.open) {
				if (!notifyOnClose) {
					closeTracker.beginProgrammaticClose()
				}
				dialog.close()
			}
			restoreFocus(dialog)
			await waitForDialogAnimations(dialog, 260)
			if (seq === closeSeq && !isOpen && !dialog.open) {
				props.onExited?.()
			}
			return
		}

		// Firefox / Safari fallback: animate via data-closing while still in top layer
		dialog.setAttribute('data-closing', 'true')
		await waitForDialogAnimations(dialog, 260)
		if (
			seq !== closeSeq
			|| (isOpen && !notifyOnClose)
			|| !dialog.hasAttribute('data-closing')
		) {
			return
		}
		dialog.removeAttribute('data-closing')
		if (dialog.open) {
			if (!notifyOnClose) {
				closeTracker.beginProgrammaticClose()
			}
			dialog.close()
		}
		restoreFocus(dialog)
		if (seq === closeSeq && !dialog.open) {
			props.onExited?.()
		}
	}

	// Open/close native modal dialog in sync with `props.open`
	createEffect(
		() => props.open,
		(open) => {
			isOpen = open
			const dialog = dialogEl
			if (!dialog) return

			if (open) {
				closeSeq++
				closeTracker.notifyOpen()
				dialog.removeAttribute('data-closing')
				if (!dialog.open) {
					const active = document.activeElement
					previousFocus = active instanceof HTMLElement ? active : null
					dialog.showModal()
				}
			} else if (dialog.open) {
				void closeDialogAnimated(dialog, false)
			}
		},
	)

	// Native close/cancel sync + Safari fallback for `closedby="any"`
	createEffect(
		() => props.closedBy ?? 'any',
		(closedBy) => {
			const dialog = dialogEl
			if (!dialog) return

			function handleClose() {
				if (!dialog) return
				const shouldNotify = closeTracker.consumeClose(dialog.open)
				if (dialog.open) return
				dialog.returnValue = ''
				restoreFocus(dialog)
				if (shouldNotify) {
					props.onClose()
					if (supportsTopLayerExit()) {
						const seq = ++closeSeq
						void waitForDialogAnimations(dialog, 260).then(() => {
							if (seq === closeSeq && !dialog.open) {
								props.onExited?.()
							}
						})
					}
				}
			}

			function handleCancel(e: Event) {
				if (closedBy === 'none') {
					e.preventDefault()
					return
				}
				if (!supportsTopLayerExit() && dialog) {
					e.preventDefault()
					void closeDialogAnimated(dialog, true)
				}
			}

			dialog.addEventListener('close', handleClose)
			dialog.addEventListener('cancel', handleCancel)

			// Fallback for browsers without native `<dialog closedby>` (Safari)
			const needsClosedByFallback =
				closedBy === 'any'
				&& typeof HTMLDialogElement !== 'undefined'
				&& !('closedBy' in HTMLDialogElement.prototype)

			let pressedOutside = false
			const handlePointerDown = (e: PointerEvent) => {
				pressedOutside = isOutsideRect(e, dialog)
			}
			const handlePointerUp = (e: PointerEvent) => {
				if (pressedOutside && isOutsideRect(e, dialog)) {
					if (!supportsTopLayerExit()) {
						void closeDialogAnimated(dialog, true)
					} else {
						dialog.close()
					}
				}
				pressedOutside = false
			}

			if (needsClosedByFallback) {
				dialog.addEventListener('pointerdown', handlePointerDown)
				dialog.addEventListener('pointerup', handlePointerUp)
			}

			return () => {
				dialog.removeEventListener('close', handleClose)
				dialog.removeEventListener('cancel', handleCancel)
				if (needsClosedByFallback) {
					dialog.removeEventListener('pointerdown', handlePointerDown)
					dialog.removeEventListener('pointerup', handlePointerUp)
				}
			}
		},
	)

	// Cleanup on unmount: cancel pending exits, close dialog, restore focus
	onSettled(() => {
		return () => {
			closeSeq++
			const dialog = dialogEl
			if (dialog?.open) {
				dialog.removeAttribute('data-closing')
				closeTracker.beginProgrammaticClose()
				dialog.close()
			}
			restoreFocus(dialog)
		}
	})

	return (
		<dialog
			ref={(el) => {
				dialogEl = el
			}}
			class={['jk-dialog', props.className]}
			data-size={props.size ?? 'md'}
			data-maximized={props.maximized ? 'true' : undefined}
			data-mobile-sheet={(props.mobileSheet ?? true) ? 'true' : undefined}
			data-testid={props.testId}
			aria-labelledby={props.ariaLabelledBy}
			aria-label={props.ariaLabel}
			closedby={props.closedBy ?? 'any'}
		>
			<div
				class={['jk-dialog-box', props.boxClassName]}
				data-testid={props.boxTestId}
			>
				{props.children}
			</div>
		</dialog>
	)
}
