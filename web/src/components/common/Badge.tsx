import { Calendar } from 'lucide-preact'
import type { ComponentChildren } from 'preact'
import type { Priority } from '../../schemas/models'
import { configuredPriorities } from '../../state/store'
import { getContrastTextColor } from '../../utils/colors'
import { t, tf, uiLocale } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'

interface PriorityBadgeProps {
	priority: Priority
	variant?: 'badge' | 'cell'
	className?: string
}

export function PriorityBadge({
	priority,
	variant = 'badge',
	className = '',
}: PriorityBadgeProps) {
	const priorityCfg = configuredPriorities.value.find((p) => p.id === priority)
	const label = priorityCfg?.name || priority
	const color = priorityCfg?.color

	if (variant === 'cell') {
		const cellClass = className
			? `jk-priority-cell ${className}`
			: 'jk-priority-cell'
		return (
			<span
				class={cellClass}
				role='status'
				aria-label={tf('arial_priority', { priority: label })}
				data-testid='task-priority-badge'
			>
				<span
					class='jk-priority-swatch'
					style={color ? { backgroundColor: color } : undefined}
					aria-hidden='true'
				/>
				<span>{label}</span>
			</span>
		)
	}

	const style = color
		? {
				backgroundColor: color,
				borderColor: color,
				color: getContrastTextColor(color),
			}
		: undefined

	const badgeClass = className
		? `jk-badge jk-uppercase ${className}`
		: 'jk-badge jk-uppercase'

	return (
		<span
			class={badgeClass}
			data-size='xs'
			data-variant={color ? undefined : 'neutral'}
			style={style}
			role='status'
			aria-label={tf('arial_priority', { priority: label })}
			data-testid='task-priority-badge'
		>
			{label}
		</span>
	)
}

interface TagBadgeProps {
	tag: string
	selected?: boolean
	onClick?: () => void
	variant?: 'pill' | 'cell'
	className?: string
}

export function TagBadge({
	tag,
	selected = false,
	onClick,
	variant = 'pill',
	className = '',
}: TagBadgeProps) {
	if (onClick && variant === 'cell') {
		const cellClass = className
			? `jk-filter-btn jk-glass-cell ${className}`
			: 'jk-filter-btn jk-glass-cell'
		return (
			<button
				type='button'
				onClick={onClick}
				class={cellClass}
				data-kind='tag'
				aria-pressed={selected}
				aria-label={tf('arial_filter_by_tag', { tag })}
			>
				{tag}
			</button>
		)
	}

	if (!onClick && variant === 'cell') {
		const cellClass = className
			? `jk-task-card-cell jk-task-card-tag ${className}`
			: 'jk-task-card-cell jk-task-card-tag'
		return (
			<span class={cellClass} data-testid={`tag-${tag}`}>
				{tag}
			</span>
		)
	}

	const badgeClass = className ? `jk-badge ${className}` : 'jk-badge'

	if (onClick) {
		return (
			<button
				type='button'
				onClick={onClick}
				class={badgeClass}
				data-size='sm'
				data-shape='pill'
				data-variant={selected ? 'soft' : 'ghost'}
				aria-pressed={selected}
				aria-label={tf('arial_filter_by_tag', { tag })}
			>
				{tag}
			</button>
		)
	}

	return (
		<span
			class={badgeClass}
			data-size='sm'
			data-shape='pill'
			data-variant='ghost'
			data-testid={`tag-${tag}`}
		>
			{tag}
		</span>
	)
}

interface MilestoneBadgeProps {
	milestone: string
	className?: string
}

export function MilestoneBadge({
	milestone,
	className = '',
}: MilestoneBadgeProps) {
	const badgeClass = className ? `jk-badge ${className}` : 'jk-badge'
	return (
		<span
			class={badgeClass}
			data-size='xs'
			data-variant='ghost'
			data-testid={`milestone-${milestone}`}
		>
			{milestone}
		</span>
	)
}

interface StatusPillProps {
	status: string
	children?: ComponentChildren
	className?: string
}

export function StatusPill({
	status,
	children,
	className = '',
}: StatusPillProps) {
	const badgeClass = className
		? `jk-badge jk-uppercase ${className}`
		: 'jk-badge jk-uppercase'
	return (
		<span class={badgeClass} data-size='sm'>
			{children || status}
		</span>
	)
}

interface TargetDateBadgeProps {
	targetAt?: string | null
	status?: string
	variant?: 'badge' | 'cell'
	className?: string
}

export function TargetDateBadge({
	targetAt,
	status,
	variant = 'badge',
	className = '',
}: TargetDateBadgeProps) {
	if (!targetAt) return null

	const date = new Date(targetAt)
	if (Number.isNaN(date.getTime())) return null

	const formatted = date.toLocaleDateString(uiLocale(), {
		month: 'short',
		day: 'numeric',
		year:
			date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
	})

	const isDone = isDoneStatus(status)
	let tone: 'ghost' | 'danger' | 'warning' = 'ghost'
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

	if (variant === 'cell') {
		const cellClass = className
			? `jk-task-card-cell jk-task-card-date ${className}`
			: 'jk-task-card-cell jk-task-card-date'
		return (
			<span
				class={cellClass}
				data-tone={tone}
				style={isDone ? { opacity: 0.6 } : undefined}
				title={tf(titleKey, { date: targetAt })}
				data-testid='target-date-badge'
			>
				<Calendar class='jk-icon-xs'>
					<title>{t('arial_target_date')}</title>
				</Calendar>
				<span>{formatted}</span>
			</span>
		)
	}

	const badgeClass = className ? `jk-badge ${className}` : 'jk-badge'

	return (
		<span
			class={badgeClass}
			data-size='xs'
			data-variant={tone}
			style={isDone ? { opacity: 0.6 } : undefined}
			title={tf(titleKey, { date: targetAt })}
			data-testid='target-date-badge'
		>
			<Calendar class='jk-icon-xs'>
				<title>{t('arial_target_date')}</title>
			</Calendar>
			<span>{formatted}</span>
		</span>
	)
}
