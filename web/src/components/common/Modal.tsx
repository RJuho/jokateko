import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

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
	children: ComponentChildren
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
 * Reusable native modal `<dialog>` wrapper.
 * Uses `showModal()`, `closedby="any"` with a Safari pointerdown/pointerup
 * outside-bounds fallback, top-layer exit animation support across browsers,
 * and restores focus to the opener on close.
 */
export function Modal({
	open,
	onClose,
	onExited,
	size = 'md',
	maximized = false,
	mobileSheet = true,
	closedBy = 'any',
	testId,
	boxTestId,
	ariaLabelledBy,
	ariaLabel,
	className = '',
	boxClassName = '',
	children,
}: ModalProps) {
	const dialogRef = useRef<HTMLDialogElement>(null)
	const previousFocusRef = useRef<HTMLElement | null>(null)
	const closingFromPropRef = useRef(false)
	const closeSeqRef = useRef(0)
	const openRef = useRef(open)
	openRef.current = open
	const onCloseRef = useRef(onClose)
	onCloseRef.current = onClose
	const onExitedRef = useRef(onExited)
	onExitedRef.current = onExited

	function restoreFocus(dialog?: HTMLDialogElement | null) {
		const prev = previousFocusRef.current
		previousFocusRef.current = null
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
		const seq = ++closeSeqRef.current
		if (supportsTopLayerExit()) {
			if (dialog.open) {
				closingFromPropRef.current = !notifyOnClose
				dialog.close()
				closingFromPropRef.current = false
			}
			restoreFocus(dialog)
			await waitForDialogAnimations(dialog, 260)
			if (seq === closeSeqRef.current && !openRef.current && !dialog.open) {
				onExitedRef.current?.()
			}
			return
		}

		// Firefox / Safari fallback: animate via data-closing while still in top layer
		dialog.setAttribute('data-closing', 'true')
		await waitForDialogAnimations(dialog, 260)
		if (
			seq !== closeSeqRef.current
			|| (openRef.current && !notifyOnClose)
			|| !dialog.hasAttribute('data-closing')
		) {
			return
		}
		dialog.removeAttribute('data-closing')
		if (dialog.open) {
			closingFromPropRef.current = !notifyOnClose
			dialog.close()
			closingFromPropRef.current = false
		}
		restoreFocus(dialog)
		if (seq === closeSeqRef.current && !dialog.open) {
			onExitedRef.current?.()
		}
	}

	// Open/close native modal dialog synchronously with `open` prop
	useLayoutEffect(() => {
		const dialog = dialogRef.current
		if (!dialog) return

		if (open) {
			closeSeqRef.current++
			dialog.removeAttribute('data-closing')
			if (!dialog.open) {
				const active = document.activeElement
				previousFocusRef.current = active instanceof HTMLElement ? active : null
				dialog.showModal()
			}
		} else if (dialog.open) {
			void closeDialogAnimated(dialog, false)
		}
	}, [open])

	// Cleanup on unmount: cancel pending exits, close dialog, restore focus
	useEffect(() => {
		return () => {
			closeSeqRef.current++
			const dialog = dialogRef.current
			if (dialog?.open) {
				dialog.removeAttribute('data-closing')
				closingFromPropRef.current = true
				dialog.close()
				closingFromPropRef.current = false
			}
			restoreFocus(dialog)
		}
	}, [])

	// Native close/cancel sync + Safari fallback for `closedby="any"`
	useEffect(() => {
		const dialog = dialogRef.current
		if (!dialog) return

		function handleClose() {
			if (!dialog) return
			dialog.returnValue = ''
			restoreFocus(dialog)
			if (!closingFromPropRef.current) {
				onCloseRef.current()
				if (supportsTopLayerExit()) {
					const seq = ++closeSeqRef.current
					void waitForDialogAnimations(dialog, 260).then(() => {
						if (seq === closeSeqRef.current && !dialog.open) {
							onExitedRef.current?.()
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
	}, [closedBy])

	const dialogClass = className ? `jk-dialog ${className}` : 'jk-dialog'
	const boxClass = boxClassName
		? `jk-dialog-box ${boxClassName}`
		: 'jk-dialog-box'

	return (
		<dialog
			ref={dialogRef}
			class={dialogClass}
			data-size={size}
			data-maximized={maximized ? 'true' : undefined}
			data-mobile-sheet={mobileSheet ? 'true' : undefined}
			data-testid={testId}
			aria-labelledby={ariaLabelledBy}
			aria-label={ariaLabel}
			{...({ closedby: closedBy } as Record<string, unknown>)}
		>
			<div class={boxClass} data-testid={boxTestId}>
				{children}
			</div>
		</dialog>
	)
}
