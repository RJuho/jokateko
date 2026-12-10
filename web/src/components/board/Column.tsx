import { ArrowUpDown, Check, Plus } from '@lucide/solid'
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import type { Column as ColumnType, Task } from '../../schemas/models'
import {
	columnSortModes,
	config,
	mode,
	type SortMode,
	setActiveColumnDetailId,
	setColumnSortMode,
	setCreateTaskInitialColumnId,
	setIsCreateTaskModalOpen,
} from '../../state/store'
import { t, tf } from '../../utils/i18n'
import { TaskCard } from './TaskCard'

interface ColumnProps {
	column: ColumnType
	tasks: Task[]
	onTaskDrop?: (taskId: string, targetStatus: string) => void
	onDragStart?: (e: DragEvent, task: Task) => void
}

export function Column(props: ColumnProps) {
	const [isDragOver, setIsDragOver] = createSignal(false)
	let sortTriggerEl: HTMLButtonElement | undefined
	let sortPopoverEl: HTMLElement | undefined

	const currentSort = () => columnSortModes()[props.column.id] || 'default'

	const safeColId = () => props.column.id.replace(/[^a-zA-Z0-9_-]/g, '-')
	const sortPopoverId = () => `column-sort-popover-${safeColId()}`
	const sortAnchorName = () => `--sort-anchor-${safeColId()}`

	const sortOptions = createMemo<{ id: SortMode; label: string }[]>(() => [
		{ id: 'default', label: t('sort_default') },
		{ id: 'priority', label: t('sort_priority') },
		{ id: 'target_at', label: t('sort_target_at') },
		{ id: 'changed_at', label: t('sort_changed_at') },
		{ id: 'created_at', label: t('sort_created_at') },
		{ id: 'title', label: t('sort_title') },
	])

	// Fallback positioning for browsers without CSS Anchor Positioning (Firefox)
	onSettled(() => {
		const popoverEl = sortPopoverEl
		if (!popoverEl) return

		const handleToggle = (e: Event) => {
			const toggleEvent = e as ToggleEvent
			if (
				toggleEvent.newState === 'open'
				&& typeof CSS !== 'undefined'
				&& !CSS.supports('position-area: block-end')
			) {
				const trigger = sortTriggerEl
				if (!trigger) return
				const rect = trigger.getBoundingClientRect()
				popoverEl.style.position = 'fixed'
				popoverEl.style.inset = 'auto'
				popoverEl.style.margin = '0'
				popoverEl.style.top = `${Math.round(rect.bottom + 4)}px`
				popoverEl.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`
			}
		}

		popoverEl.addEventListener('toggle', handleToggle)
		return () => popoverEl.removeEventListener('toggle', handleToggle)
	})

	const isLive = () => mode() === 'live'
	const isCreatable = createMemo(() => {
		const creatableStates = config().board.creatable_states ?? ['backlog']
		return (
			creatableStates.length === 0 || creatableStates.includes(props.column.id)
		)
	})

	function handleDragOver(e: DragEvent) {
		if (!isLive()) {
			return
		}
		e.preventDefault()
		if (e.dataTransfer) {
			e.dataTransfer.dropEffect = 'move'
		}
		setIsDragOver(true)
	}

	function handleDragLeave() {
		setIsDragOver(false)
	}

	function handleDrop(e: DragEvent) {
		if (!isLive()) {
			return
		}
		e.preventDefault()
		setIsDragOver(false)
		const taskId = e.dataTransfer?.getData('text/plain')
		if (taskId) {
			props.onTaskDrop?.(taskId, props.column.id)
		}
	}

	return (
		<section
			id={`kanban-col-${props.column.id}`}
			class='jk-column'
			data-drag-over={isDragOver() ? 'true' : undefined}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			aria-label={tf('arial_kanban_column', { name: props.column.name })}
			data-testid={`column-${props.column.id}`}
		>
			{/* Column Header: dappled Liquid Glass flanks framing a full-height canvas pill */}
			<div
				class='jk-column-header jk-glass-surface'
				data-glass-active='true'
				style={{ '--glass-color': props.column.color }}
				data-testid={`column-header-${props.column.id}`}
			>
				<div class='jk-column-header-pill'>
					{/* Left: Button to open Column Details modal */}
					<button
						type='button'
						class='jk-column-trigger'
						onClick={() => setActiveColumnDetailId(props.column.id)}
						aria-label={tf('arial_column_info', { name: props.column.name })}
						title={tf('arial_column_info_title', { name: props.column.name })}
						data-testid={`column-header-pill-${props.column.id}`}
					>
						<span
							class='jk-column-count'
							data-testid='column-task-count'
							title={tf('arial_column_task_count', {
								count: props.tasks.length,
								name: props.column.name,
							})}
						>
							{props.tasks.length}
						</span>
						<h3 class='jk-column-name'>{props.column.name}</h3>
						<Show when={props.column.handled_by}>
							{(handledBy) => (
								<div
									class='jk-tooltip jk-shrink-0'
									data-tip={
										props.column.instructions
											? `${handledBy()}: ${props.column.instructions}`
											: `Handled by ${handledBy()}`
									}
								>
									<span
										class='jk-column-role'
										data-testid={`column-role-${props.column.id}`}
									>
										{handledBy()}
									</span>
								</div>
							)}
						</Show>
					</button>

					{/* Right: Actions (Plus Button + Native Popover Sort Control) */}
					<div class='jk-column-actions'>
						<Show when={isLive() && isCreatable()}>
							<button
								type='button'
								onClick={() => {
									setCreateTaskInitialColumnId(props.column.id)
									setIsCreateTaskModalOpen(true)
								}}
								class='jk-column-icon-btn'
								aria-label={tf('arial_add_task_to_column', {
									name: props.column.name,
								})}
								data-testid={`add-task-${props.column.id}`}
							>
								<Plus class='jk-icon-sm' strokeWidth={2.5} aria-hidden='true' />
							</button>
						</Show>

						<button
							ref={(el) => {
								sortTriggerEl = el
							}}
							type='button'
							class='jk-column-icon-btn'
							data-active={currentSort() !== 'default' ? 'true' : undefined}
							style={{ 'anchor-name': sortAnchorName() }}
							aria-label={tf('arial_sort_column', { name: props.column.name })}
							title={tf('arial_sort_by_title', {
								sort:
									sortOptions().find((o) => o.id === currentSort())?.label
									|| t('sort_by'),
							})}
							data-testid={`column-sort-button-${props.column.id}`}
							popovertarget={sortPopoverId()}
						>
							<ArrowUpDown class='jk-icon-sm' aria-hidden='true' />
						</button>

						<section
							ref={(el) => {
								sortPopoverEl = el
							}}
							id={sortPopoverId()}
							class='jk-popover jk-menu'
							data-align='end'
							style={{ 'position-anchor': sortAnchorName() }}
							aria-label={t('arial_sort_options')}
							data-testid={`column-sort-menu-${props.column.id}`}
							popover='auto'
						>
							<div class='jk-menu-title'>
								{t('sort_by')} ({props.column.name})
							</div>
							<For each={sortOptions()}>
								{(opt) => (
									<button
										type='button'
										class='jk-menu-item'
										data-active={currentSort() === opt.id ? 'true' : undefined}
										onClick={() => {
											setColumnSortMode(props.column.id, opt.id)
											sortPopoverEl?.hidePopover?.()
										}}
										data-testid={`column-sort-option-${props.column.id}-${opt.id}`}
									>
										<span>{opt.label}</span>
										<Show when={currentSort() === opt.id}>
											<Check
												class='jk-icon-sm'
												strokeWidth={2.5}
												aria-hidden='true'
											/>
										</Show>
									</button>
								)}
							</For>
						</section>
					</div>
				</div>
			</div>

			{/* Task Cards List */}
			<ul
				class='jk-column-list'
				aria-label={tf('arial_column_tasks', { name: props.column.name })}
			>
				<For
					each={props.tasks}
					keyed={(task) => task.id}
					fallback={
						<li class='jk-column-empty'>
							<span>{t('no_tasks')}</span>
						</li>
					}
				>
					{(task) => (
						<li>
							<TaskCard task={task()} onDragStart={props.onDragStart} />
						</li>
					)}
				</For>
			</ul>
		</section>
	)
}
