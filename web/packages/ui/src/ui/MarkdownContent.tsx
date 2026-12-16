import { createEffect, createSignal, Show } from 'solid-js'
import { createMermaidEffect } from '../primitives/createMermaidEffect'

export interface MarkdownContentProps {
	/**
	 * Server-sanitized HTML rendered from Markdown (`body_html` ONLY).
	 * Never pass raw untrusted HTML or Markdown here.
	 */
	html?: string | null
	/** Plain-text fallback shown inside `<p>` when `html` is absent. */
	fallbackText?: string | null
	/** Active dark/light theme flag for Mermaid diagram rendering. */
	isDark: boolean
	className?: string
	testId?: string
	/** Optional click delegate (e.g. for interactive checklist checkboxes). */
	onClick?: (e: MouseEvent) => void
}

/**
 * Reusable store-free prose container that renders server-sanitized Markdown
 * HTML (`body_html`) and automatically mounts/re-renders embedded Mermaid
 * diagrams on content or theme changes.
 */
export function MarkdownContent(props: MarkdownContentProps) {
	const [containerEl, setContainerEl] = createSignal<
		HTMLDivElement | undefined
	>(undefined)

	createMermaidEffect(
		containerEl,
		() => props.html,
		() => props.isDark,
	)

	// Delegate clicks on interactive elements rendered inside `innerHTML`
	// (such as acceptance-criteria checkboxes) without making the container interactive.
	createEffect(
		() => [containerEl(), Boolean(props.onClick)] as const,
		([el, hasClick]) => {
			if (!el || !hasClick) return
			const handleClick = (e: MouseEvent) => props.onClick?.(e)
			el.addEventListener('click', handleClick)
			return () => el.removeEventListener('click', handleClick)
		},
	)

	return (
		<Show
			when={props.html}
			fallback={
				<div
					ref={setContainerEl}
					class={['prose prose-sm', props.className]}
					data-testid={props.testId}
				>
					<p style={{ 'white-space': 'pre-wrap' }}>{props.fallbackText}</p>
				</div>
			}
		>
			{(html) => (
				<div
					ref={setContainerEl}
					class={['prose prose-sm', props.className]}
					data-testid={props.testId}
					innerHTML={html()}
				/>
			)}
		</Show>
	)
}
