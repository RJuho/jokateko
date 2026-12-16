import type { JSX } from '@solidjs/web'
import { createEffect, Show } from 'solid-js'
import { createClipboardCopy } from '../primitives/createClipboardCopy'

export interface CopyButtonProps {
	/** Text to copy to clipboard, or a thunk computed on click. */
	text: string | (() => string)
	/** Content shown in default (not copied) state. */
	label?: JSX.Element
	/** Content shown while the temporary copied state is active. */
	copiedLabel?: JSX.Element
	/** Optional render-child override receiving the `copied` accessor. */
	children?: (copied: () => boolean) => JSX.Element
	title?: string
	copiedTitle?: string
	ariaLabel?: string
	className?: string
	testId?: string
	durationMs?: number
	stopPropagation?: boolean
	/** When this value changes, any active copied indicator resets immediately. */
	resetKey?: unknown
}

/**
 * Reusable store-free copy-to-clipboard button with timed feedback.
 */
export function CopyButton(props: CopyButtonProps) {
	const clipboard = createClipboardCopy(() => props.durationMs)

	createEffect(
		() => props.resetKey,
		() => {
			clipboard.reset()
		},
		{ defer: true },
	)

	function handleClick(e: MouseEvent) {
		if (props.stopPropagation) {
			e.stopPropagation()
		}
		const content = typeof props.text === 'function' ? props.text() : props.text
		if (content) {
			void clipboard.copy(content)
		}
	}

	return (
		<button
			type='button'
			onClick={handleClick}
			class={props.className}
			title={
				clipboard.copied() ? (props.copiedTitle ?? props.title) : props.title
			}
			aria-label={props.ariaLabel}
			data-testid={props.testId}
		>
			{props.children ? (
				props.children(clipboard.copied)
			) : (
				<Show when={clipboard.copied()} fallback={props.label}>
					{props.copiedLabel ?? props.label}
				</Show>
			)}
		</button>
	)
}

export interface CopyIdButtonProps {
	value: string
	copiedText: string
	title: string
	copiedTitle: string
	ariaLabel: string
	className?: string
	testId?: string
	durationMs?: number
	stopPropagation?: boolean
	resetKey?: unknown
}

/**
 * Width-stabilized monospace ID copy button (`jk-copy-id` + `jk-copy-stack`)
 * that swaps the displayed ID for `copiedText` without shifting layout.
 */
export function CopyIdButton(props: CopyIdButtonProps) {
	return (
		<CopyButton
			text={() => props.value}
			className={
				props.className ? `jk-copy-id ${props.className}` : 'jk-copy-id'
			}
			title={props.title}
			copiedTitle={props.copiedTitle}
			ariaLabel={props.ariaLabel}
			testId={props.testId}
			durationMs={props.durationMs}
			stopPropagation={props.stopPropagation}
			resetKey={props.resetKey}
		>
			{(copied) => (
				<span class='jk-copy-stack'>
					<span class='jk-copy-stack-ghost' aria-hidden='true'>
						{props.value}
					</span>
					<span class={{ 'jk-copy-stack-copied': copied() }}>
						{copied() ? props.copiedText : props.value}
					</span>
				</span>
			)}
		</CopyButton>
	)
}
