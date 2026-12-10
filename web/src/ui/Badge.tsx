import { Calendar } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Match, Show, Switch } from 'solid-js'
import { getContrastTextColor } from '../utils/colors'

export interface PriorityPillProps {
	label: string
	color?: string
	variant?: 'badge' | 'cell'
	ariaLabel?: string
	testId?: string
	className?: string
}

export function PriorityPill(props: PriorityPillProps) {
	return (
		<Show
			when={props.variant === 'cell'}
			fallback={
				<span
					class={['jk-badge jk-uppercase', props.className]}
					data-size='xs'
					data-variant={props.color ? undefined : 'neutral'}
					style={
						props.color
							? {
									'background-color': props.color,
									'border-color': props.color,
									color: getContrastTextColor(props.color),
								}
							: undefined
					}
					role='status'
					aria-label={props.ariaLabel}
					data-testid={props.testId ?? 'task-priority-badge'}
				>
					{props.label}
				</span>
			}
		>
			<span
				class={['jk-priority-cell', props.className]}
				role='status'
				aria-label={props.ariaLabel}
				data-testid={props.testId ?? 'task-priority-badge'}
			>
				<span
					class='jk-priority-swatch'
					style={props.color ? { 'background-color': props.color } : undefined}
					aria-hidden='true'
				/>
				<span>{props.label}</span>
			</span>
		</Show>
	)
}

export interface TagPillProps {
	tag: string
	selected?: boolean
	onClick?: () => void
	variant?: 'pill' | 'cell'
	ariaLabel?: string
	testId?: string
	className?: string
}

export function TagPill(props: TagPillProps) {
	return (
		<Switch
			fallback={
				<span
					class={['jk-badge', props.className]}
					data-size='sm'
					data-shape='pill'
					data-variant='ghost'
					data-testid={props.testId ?? `tag-${props.tag}`}
				>
					{props.tag}
				</span>
			}
		>
			<Match when={Boolean(props.onClick) && props.variant === 'cell'}>
				<button
					type='button'
					onClick={() => props.onClick?.()}
					class={['jk-filter-btn jk-glass-cell', props.className]}
					data-kind='tag'
					aria-pressed={props.selected ? 'true' : 'false'}
					aria-label={props.ariaLabel}
					data-testid={props.testId}
				>
					{props.tag}
				</button>
			</Match>
			<Match when={!props.onClick && props.variant === 'cell'}>
				<span
					class={['jk-task-card-cell jk-task-card-tag', props.className]}
					data-testid={props.testId ?? `tag-${props.tag}`}
				>
					{props.tag}
				</span>
			</Match>
			<Match when={Boolean(props.onClick)}>
				<button
					type='button'
					onClick={() => props.onClick?.()}
					class={['jk-badge', props.className]}
					data-size='sm'
					data-shape='pill'
					data-variant={props.selected ? 'soft' : 'ghost'}
					aria-pressed={props.selected ? 'true' : 'false'}
					aria-label={props.ariaLabel}
					data-testid={props.testId}
				>
					{props.tag}
				</button>
			</Match>
		</Switch>
	)
}

export interface MilestonePillProps {
	milestone: string
	testId?: string
	className?: string
}

export function MilestonePill(props: MilestonePillProps) {
	return (
		<span
			class={['jk-badge', props.className]}
			data-size='xs'
			data-variant='ghost'
			data-testid={props.testId ?? `milestone-${props.milestone}`}
		>
			{props.milestone}
		</span>
	)
}

export interface StatusPillProps {
	status: string
	children?: JSX.Element
	className?: string
}

export function StatusPill(props: StatusPillProps) {
	return (
		<span class={['jk-badge jk-uppercase', props.className]} data-size='sm'>
			{props.children ?? props.status}
		</span>
	)
}

export type DateBadgeTone = 'ghost' | 'danger' | 'warning'

export interface DateBadgeProps {
	formattedDate: string
	tone?: DateBadgeTone
	dimmed?: boolean
	title?: string
	iconTitle?: string
	variant?: 'badge' | 'cell'
	testId?: string
	className?: string
}

export function DateBadge(props: DateBadgeProps) {
	return (
		<Show
			when={props.variant === 'cell'}
			fallback={
				<span
					class={['jk-badge', props.className]}
					data-size='xs'
					data-variant={props.tone ?? 'ghost'}
					style={props.dimmed ? { opacity: 0.6 } : undefined}
					title={props.title}
					data-testid={props.testId ?? 'target-date-badge'}
				>
					<Calendar class='jk-icon-xs'>
						<Show when={props.iconTitle}>
							{(titleText) => <title>{titleText()}</title>}
						</Show>
					</Calendar>
					<span>{props.formattedDate}</span>
				</span>
			}
		>
			<span
				class={['jk-task-card-cell jk-task-card-date', props.className]}
				data-tone={props.tone ?? 'ghost'}
				style={props.dimmed ? { opacity: 0.6 } : undefined}
				title={props.title}
				data-testid={props.testId ?? 'target-date-badge'}
			>
				<Calendar class='jk-icon-xs'>
					<Show when={props.iconTitle}>
						{(titleText) => <title>{titleText()}</title>}
					</Show>
				</Calendar>
				<span>{props.formattedDate}</span>
			</span>
		</Show>
	)
}
