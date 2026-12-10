import { createMemo, Show } from 'solid-js'
import type { Priority } from '../../schemas/models'
import { configuredPriorities } from '../../state/store'
import {
	DateBadge,
	type DateBadgeTone,
	MilestonePill,
	PriorityPill,
	StatusPill,
	TagPill,
} from '../../ui/Badge'
import { t, tf, uiLocale } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'

export { StatusPill }

export interface PriorityBadgeProps {
	priority: Priority
	variant?: 'badge' | 'cell'
	className?: string
}

export function PriorityBadge(props: PriorityBadgeProps) {
	const cfg = createMemo(() =>
		configuredPriorities().find((p) => p.id === props.priority),
	)
	const label = () => cfg()?.name || props.priority

	return (
		<PriorityPill
			label={label()}
			color={cfg()?.color}
			variant={props.variant ?? 'badge'}
			ariaLabel={tf('arial_priority', { priority: label() })}
			className={props.className}
		/>
	)
}

export interface TagBadgeProps {
	tag: string
	selected?: boolean
	onClick?: () => void
	variant?: 'pill' | 'cell'
	className?: string
}

export function TagBadge(props: TagBadgeProps) {
	return (
		<TagPill
			tag={props.tag}
			selected={props.selected}
			onClick={props.onClick}
			variant={props.variant ?? 'pill'}
			ariaLabel={tf('arial_filter_by_tag', { tag: props.tag })}
			className={props.className}
		/>
	)
}

export interface MilestoneBadgeProps {
	milestone: string
	className?: string
}

export function MilestoneBadge(props: MilestoneBadgeProps) {
	return (
		<MilestonePill milestone={props.milestone} className={props.className} />
	)
}

export interface TargetDateBadgeProps {
	targetAt?: string | null
	status?: string
	variant?: 'badge' | 'cell'
	className?: string
}

export function TargetDateBadge(props: TargetDateBadgeProps) {
	const dateInfo = createMemo(() => {
		const raw = props.targetAt
		if (!raw) return null

		const date = new Date(raw)
		if (Number.isNaN(date.getTime())) return null

		const formattedDate = date.toLocaleDateString(uiLocale(), {
			month: 'short',
			day: 'numeric',
			year:
				date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
		})

		const isDone = isDoneStatus(props.status)
		let tone: DateBadgeTone = 'ghost'
		let titleKey:
			| 'arial_target_title'
			| 'arial_target_overdue_title'
			| 'arial_target_approaching_title' = 'arial_target_title'

		if (!isDone) {
			const today = new Date()
			today.setHours(0, 0, 0, 0)
			const targetDay = new Date(date)
			targetDay.setHours(0, 0, 0, 0)
			const diffDays = Math.ceil(
				(targetDay.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
			)

			if (diffDays < 0) {
				tone = 'danger'
				titleKey = 'arial_target_overdue_title'
			} else if (diffDays <= 3) {
				tone = 'warning'
				titleKey = 'arial_target_approaching_title'
			}
		}

		return {
			formattedDate,
			tone,
			isDone,
			title: tf(titleKey, { date: raw }),
		}
	})

	return (
		<Show when={dateInfo()}>
			{(info) => (
				<DateBadge
					formattedDate={info().formattedDate}
					tone={info().tone}
					dimmed={info().isDone}
					title={info().title}
					iconTitle={t('arial_target_date')}
					variant={props.variant ?? 'badge'}
					className={props.className}
				/>
			)}
		</Show>
	)
}
