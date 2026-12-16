import { createMemo, For, Show } from 'solid-js'
import { navigateTo } from '../../router'
import type { Task } from '../../schemas/models'
import { mode, tasks } from '../../state/store'
import { CopyIdButton } from '../../ui/CopyButton'
import { t, tf } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'
import { PriorityBadge, TagBadge, TargetDateBadge } from '../common/Badge'

interface TaskCardProps {
	task: Task
	onDragStart?: (e: DragEvent, task: Task) => void
}

export function TaskCard(props: TaskCardProps) {
	const isLive = () => mode() === 'live'

	// Calculate if task has unfinished dependencies
	const isBlocked = createMemo(() => {
		const deps = props.task.dependencies
		if (!deps || deps.length === 0) {
			return false
		}
		const allTasks = tasks()
		return deps.some((depId) => {
			const dep = allTasks.find((t) => t.id === depId)
			return !isDoneStatus(dep?.status)
		})
	})

	const criteriaProgress = createMemo(() => {
		const total = props.task.total_criteria
		if (total === undefined || total <= 0) return null
		return `${props.task.completed_criteria ?? 0}/${total}`
	})

	const hasFooter = createMemo(() =>
		Boolean(
			criteriaProgress()
				|| props.task.target_at
				|| props.task.milestone
				|| (props.task.tags && props.task.tags.length > 0),
		),
	)

	function handleClick() {
		navigateTo(`task/${props.task.id}`)
	}

	return (
		<article
			class='jk-task-card'
			data-draggable={isLive() ? 'true' : undefined}
			data-blocked={isBlocked() ? 'true' : undefined}
			data-testid={`task-card-${props.task.id}`}
			title={
				isBlocked()
					? tf('arial_blocked_by', {
							dependencies: props.task.dependencies.join(', '),
						})
					: undefined
			}
			draggable={isLive() ? 'true' : 'false'}
			onDragStart={(e) => props.onDragStart?.(e, props.task)}
		>
			<div class='jk-task-card-lane'>
				{/* Card Header: Priority & Clickable Copy ID */}
				<div class='jk-task-card-head'>
					<PriorityBadge priority={props.task.priority} variant='cell' />
					<div class='jk-task-card-head-right'>
						<CopyIdButton
							value={props.task.id}
							copiedText={t('id_copied')}
							title={t('arial_click_to_copy_id')}
							copiedTitle={t('copied')}
							ariaLabel={tf('arial_copy_task_id', { id: props.task.id })}
							stopPropagation
						/>
					</div>
				</div>

				{/* Clickable Card Body & Flush Hairline Footer */}
				<button
					type='button'
					draggable={isLive() ? 'true' : 'false'}
					onDragStart={(e) => props.onDragStart?.(e, props.task)}
					onClick={handleClick}
					class='jk-task-card-body'
					title={tf('arial_open_task', {
						title: props.task.title,
						priority: props.task.priority,
					})}
				>
					<span class='jk-sr-only'>
						{tf('arial_priority', { priority: props.task.priority })}:{' '}
					</span>
					<div class='jk-task-card-main'>
						<h4 class='jk-task-card-title jk-clamp-2'>{props.task.title}</h4>

						<Show when={props.task.summary}>
							{(summary) => (
								<p class='jk-task-card-summary jk-clamp-2'>{summary()}</p>
							)}
						</Show>
					</div>

					<Show when={hasFooter()}>
						<div class='jk-task-card-footer'>
							<div class='jk-task-card-meta'>
								<Show when={criteriaProgress()}>
									{(progress) => (
										<span
											class='jk-task-card-cell jk-task-card-criteria'
											title={t('arial_checklist_progress')}
										>
											<span class='jk-sr-only'>
												{t('arial_checklist_progress')}:{' '}
											</span>
											<span>{progress()}</span>
										</span>
									)}
								</Show>

								<Show when={props.task.target_at}>
									{(targetAt) => (
										<TargetDateBadge
											targetAt={targetAt()}
											status={props.task.status}
											variant='cell'
										/>
									)}
								</Show>

								<Show when={props.task.milestone}>
									{(milestone) => (
										<span
											class='jk-task-card-cell jk-task-card-milestone'
											title={tf('arial_milestone_badge', {
												milestone: milestone(),
											})}
										>
											<span class='jk-task-card-milestone-text'>
												{milestone()}
											</span>
										</span>
									)}
								</Show>
							</div>

							<Show when={props.task.tags && props.task.tags.length > 0}>
								<div class='jk-task-card-tags'>
									<For each={props.task.tags.slice(0, 2)}>
										{(tag) => <TagBadge tag={tag} variant='cell' />}
									</For>
									<Show when={props.task.tags.length > 2}>
										<span class='jk-task-card-cell jk-task-card-tag-more'>
											+{props.task.tags.length - 2}
										</span>
									</Show>
								</div>
							</Show>
						</div>
					</Show>
				</button>
			</div>
		</article>
	)
}
