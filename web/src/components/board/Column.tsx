import { ArrowUpDown, Check, Plus } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Column as ColumnType, Task } from '../../schemas/models'
import {
	activeColumnDetailId,
	columnSortModes,
	config,
	createTaskInitialColumnId,
	isCreateTaskModalOpen,
	mode,
	type SortMode,
	setColumnSortMode,
} from '../../state/store'
import { t, tf } from '../../utils/i18n'
import { TaskCard } from './TaskCard'

interface ColumnProps {
	column: ColumnType
	tasks: Task[]
	onTaskDrop?: (taskId: string, targetStatus: string) => void
	onDragStart?: (e: DragEvent, task: Task) => void
}

export function Column({
	column,
	tasks,
	onTaskDrop,
	onDragStart,
}: ColumnProps) {
	const [isDragOver, setIsDragOver] = useState(false)
	const sortTriggerRef = useRef<HTMLButtonElement>(null)
	const sortPopoverRef = useRef<HTMLElement>(null)
	const currentSort = columnSortModes.value[column.id] || 'default'

	const safeColId = column.id.replace(/[^a-zA-Z0-9_-]/g, '-')
	const sortPopoverId = `column-sort-popover-${safeColId}`
	const sortAnchorName = `--sort-anchor-${safeColId}`

	const sortOptions: { id: SortMode; label: string }[] = [
		{ id: 'default', label: t('sort_default') },
		{ id: 'priority', label: t('sort_priority') },
		{ id: 'target_at', label: t('sort_target_at') },
		{ id: 'changed_at', label: t('sort_changed_at') },
		{ id: 'created_at', label: t('sort_created_at') },
		{ id: 'title', label: t('sort_title') },
	]

	// Fallback positioning for browsers without CSS Anchor Positioning (Firefox)
	useEffect(() => {
		const popoverEl = sortPopoverRef.current
		if (!popoverEl) return

		const handleToggle = (e: Event) => {
			const toggleEvent = e as ToggleEvent
			if (
				toggleEvent.newState === 'open'
				&& typeof CSS !== 'undefined'
				&& !CSS.supports('position-area: block-end')
			) {
				const trigger = sortTriggerRef.current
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
	}, [])

	const isLive = mode.value === 'live'
	const creatableStates = config.value.board.creatable_states ?? ['backlog']
	const isCreatable =
		creatableStates.length === 0 || creatableStates.includes(column.id)

	function handleDragOver(e: DragEvent) {
		if (!isLive) {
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
		if (!isLive) {
			return
		}
		e.preventDefault()
		setIsDragOver(false)
		const taskId = e.dataTransfer?.getData('text/plain')
		if (taskId) {
			onTaskDrop?.(taskId, column.id)
		}
	}

	return (
		<section
			id={`kanban-col-${column.id}`}
			class='jk-column'
			data-drag-over={isDragOver ? 'true' : undefined}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			aria-label={tf('arial_kanban_column', { name: column.name })}
			data-testid={`column-${column.id}`}
		>
			{/* Column Header: dappled Liquid Glass flanks framing a full-height canvas pill */}
			<div
				class='jk-column-header jk-glass-surface'
				data-glass-active='true'
				style={{ '--glass-color': column.color } as Record<string, string>}
				data-testid={`column-header-${column.id}`}
			>
				<div class='jk-column-header-pill'>
					{/* Left: Button to open Column Details modal */}
					<button
						type='button'
						class='jk-column-trigger'
						onClick={() => {
							activeColumnDetailId.value = column.id
						}}
						aria-label={tf('arial_column_info', { name: column.name })}
						title={tf('arial_column_info_title', { name: column.name })}
						data-testid={`column-header-pill-${column.id}`}
					>
						<span
							class='jk-column-count'
							data-testid='column-task-count'
							title={tf('arial_column_task_count', {
								count: tasks.length,
								name: column.name,
							})}
						>
							{tasks.length}
						</span>
						<h3 class='jk-column-name'>{column.name}</h3>
						{column.handled_by && (
							<div
								class='jk-tooltip jk-shrink-0'
								data-tip={
									column.instructions
										? `${column.handled_by}: ${column.instructions}`
										: `Handled by ${column.handled_by}`
								}
							>
								<span
									class='jk-column-role'
									data-testid={`column-role-${column.id}`}
								>
									{column.handled_by}
								</span>
							</div>
						)}
					</button>

					{/* Right: Actions (Plus Button + Native Popover Sort Control) */}
					<div class='jk-column-actions'>
						{isLive && isCreatable && (
							<button
								type='button'
								onClick={() => {
									createTaskInitialColumnId.value = column.id
									isCreateTaskModalOpen.value = true
								}}
								class='jk-column-icon-btn'
								aria-label={tf('arial_add_task_to_column', {
									name: column.name,
								})}
								data-testid={`add-task-${column.id}`}
							>
								<Plus class='jk-icon-sm' strokeWidth={2.5} aria-hidden='true' />
							</button>
						)}

						<button
							ref={sortTriggerRef}
							type='button'
							class='jk-column-icon-btn'
							data-active={currentSort !== 'default' ? 'true' : undefined}
							style={{ anchorName: sortAnchorName } as Record<string, string>}
							aria-label={tf('arial_sort_column', { name: column.name })}
							title={tf('arial_sort_by_title', {
								sort:
									sortOptions.find((o) => o.id === currentSort)?.label
									|| t('sort_by'),
							})}
							data-testid={`column-sort-button-${column.id}`}
							{...({ popovertarget: sortPopoverId } as Record<string, unknown>)}
						>
							<ArrowUpDown class='jk-icon-sm' aria-hidden='true' />
						</button>

						<section
							ref={sortPopoverRef}
							id={sortPopoverId}
							class='jk-popover jk-menu'
							data-align='end'
							style={
								{ positionAnchor: sortAnchorName } as Record<string, string>
							}
							aria-label={t('arial_sort_options')}
							data-testid={`column-sort-menu-${column.id}`}
							{...({ popover: 'auto' } as Record<string, unknown>)}
						>
							<div class='jk-menu-title'>
								{t('sort_by')} ({column.name})
							</div>
							{sortOptions.map((opt) => (
								<button
									key={opt.id}
									type='button'
									class='jk-menu-item'
									data-active={currentSort === opt.id ? 'true' : undefined}
									onClick={() => {
										setColumnSortMode(column.id, opt.id)
										sortPopoverRef.current?.hidePopover?.()
									}}
									data-testid={`column-sort-option-${column.id}-${opt.id}`}
								>
									<span>{opt.label}</span>
									{currentSort === opt.id && (
										<Check
											class='jk-icon-sm'
											strokeWidth={2.5}
											aria-hidden='true'
										/>
									)}
								</button>
							))}
						</section>
					</div>
				</div>
			</div>

			{/* Task Cards List */}
			<ul
				class='jk-column-list'
				aria-label={tf('arial_column_tasks', { name: column.name })}
			>
				{tasks.map((task) => (
					<li key={task.id}>
						<TaskCard task={task} onDragStart={onDragStart} />
					</li>
				))}

				{tasks.length === 0 && (
					<li class='jk-column-empty'>
						<span>{t('no_tasks')}</span>
					</li>
				)}
			</ul>
		</section>
	)
}
