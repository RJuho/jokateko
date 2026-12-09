import { useMemo, useState } from 'preact/hooks'
import { navigateTo } from '../../router'
import type { Task } from '../../schemas/models'
import { mode, tasks } from '../../state/store'
import { copyToClipboard } from '../../utils/clipboard'
import { t, tf } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'
import { PriorityBadge, TagBadge, TargetDateBadge } from '../common/Badge'

interface TaskCardProps {
	task: Task
	onDragStart?: (e: DragEvent, task: Task) => void
}

export function TaskCard({ task, onDragStart }: TaskCardProps) {
	const isLive = mode.value === 'live'
	const [idCopied, setIdCopied] = useState(false)

	async function handleCopyId(e: MouseEvent) {
		e.stopPropagation()
		if (await copyToClipboard(task.id)) {
			setIdCopied(true)
			setTimeout(() => setIdCopied(false), 1500)
		}
	}

	// Calculate if task has unfinished dependencies
	const isBlocked = useMemo(() => {
		if (!task.dependencies || task.dependencies.length === 0) {
			return false
		}
		return task.dependencies.some((depId) => {
			const dep = tasks.value.find((t) => t.id === depId)
			return !isDoneStatus(dep?.status)
		})
	}, [task.dependencies, tasks.value])

	const hasCriteria =
		task.total_criteria !== undefined && task.total_criteria > 0
	const criteriaProgress = hasCriteria
		? `${task.completed_criteria ?? 0}/${task.total_criteria}`
		: null

	const hasFooter = Boolean(
		criteriaProgress
			|| task.target_at
			|| task.milestone
			|| (task.tags && task.tags.length > 0),
	)

	function handleClick() {
		navigateTo(`task/${task.id}`)
	}

	return (
		<article
			class='jk-task-card'
			data-draggable={isLive ? 'true' : undefined}
			data-blocked={isBlocked ? 'true' : undefined}
			data-testid={`task-card-${task.id}`}
			title={
				isBlocked
					? tf('arial_blocked_by', {
							dependencies: task.dependencies.join(', '),
						})
					: undefined
			}
			draggable={isLive}
			onDragStart={(e) => onDragStart?.(e, task)}
		>
			<div class='jk-task-card-lane'>
				{/* Card Header: Priority & Clickable Copy ID */}
				<div class='jk-task-card-head'>
					<PriorityBadge priority={task.priority} variant='cell' />
					<div class='jk-task-card-head-right'>
						<button
							type='button'
							onClick={handleCopyId}
							class='jk-copy-id'
							title={idCopied ? t('copied') : t('arial_click_to_copy_id')}
							aria-label={tf('arial_copy_task_id', { id: task.id })}
						>
							<span class='jk-copy-stack'>
								<span class='jk-copy-stack-ghost' aria-hidden='true'>
									{task.id}
								</span>
								<span class={idCopied ? 'jk-copy-stack-copied' : ''}>
									{idCopied ? t('id_copied') : task.id}
								</span>
							</span>
						</button>
					</div>
				</div>

				{/* Clickable Card Body & Flush Hairline Footer */}
				<button
					type='button'
					draggable={isLive}
					onDragStart={(e) => onDragStart?.(e, task)}
					onClick={handleClick}
					class='jk-task-card-body'
					aria-label={tf('arial_open_task', {
						title: task.title,
						priority: task.priority,
					})}
				>
					<div class='jk-task-card-main'>
						<h4 class='jk-task-card-title jk-clamp-2'>{task.title}</h4>

						{task.summary && (
							<p class='jk-task-card-summary jk-clamp-2'>{task.summary}</p>
						)}
					</div>

					{hasFooter && (
						<div class='jk-task-card-footer'>
							<div class='jk-task-card-meta'>
								{criteriaProgress && (
									<span
										class='jk-task-card-cell jk-task-card-criteria'
										title={t('arial_checklist_progress')}
									>
										<span class='jk-sr-only'>
											{t('arial_checklist_progress')}:{' '}
										</span>
										<span>{criteriaProgress}</span>
									</span>
								)}

								{task.target_at && (
									<TargetDateBadge
										targetAt={task.target_at}
										status={task.status}
										variant='cell'
									/>
								)}

								{task.milestone && (
									<span
										class='jk-task-card-cell jk-task-card-milestone'
										title={tf('arial_milestone_badge', {
											milestone: task.milestone,
										})}
									>
										<span class='jk-task-card-milestone-text'>
											{task.milestone}
										</span>
									</span>
								)}
							</div>

							{task.tags && task.tags.length > 0 && (
								<div class='jk-task-card-tags'>
									{task.tags.slice(0, 2).map((tag) => (
										<TagBadge key={tag} tag={tag} variant='cell' />
									))}
									{task.tags.length > 2 && (
										<span class='jk-task-card-cell jk-task-card-tag-more'>
											+{task.tags.length - 2}
										</span>
									)}
								</div>
							)}
						</div>
					)}
				</button>
			</div>
		</article>
	)
}
