import { useRef, useState } from 'preact/hooks'
import type { Task } from '../../schemas/models'
import {
	columnTasks,
	config,
	filteredTasks,
	mode,
	tasks,
	upsertTask,
} from '../../state/store'
import { t, tf } from '../../utils/i18n'
import { Column } from './Column'

export function KanbanBoard() {
	const cols = config.value.board.columns
	const groupedTasks = columnTasks.value
	const isLive = mode.value === 'live'
	const [activeMobileColumn, setActiveMobileColumn] = useState<string>(
		cols[0]?.id || 'backlog',
	)
	const mainRef = useRef<HTMLElement>(null)

	function handleDragStart(e: DragEvent, task: Task) {
		if (e.dataTransfer) {
			e.dataTransfer.setData('text/plain', task.id)
			e.dataTransfer.effectAllowed = 'move'
		}
	}

	async function handleTaskDrop(taskId: string, targetStatus: string) {
		const task = tasks.value.find((t) => t.id === taskId)
		if (!task || task.status === targetStatus) {
			return
		}

		// Optimistic update
		const prevStatus = task.status
		upsertTask({ ...task, status: targetStatus })

		if (!isLive) {
			return
		}

		try {
			const res = await fetch(
				`/api/tasks/${encodeURIComponent(taskId)}/status`,
				{
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ status: targetStatus }),
				},
			)
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`)
			}
		} catch (err) {
			console.error('Failed to update task status:', err)
			// Rollback on error
			upsertTask({ ...task, status: prevStatus })
		}
	}

	function scrollToColumn(colId: string) {
		setActiveMobileColumn(colId)
		const container = mainRef.current
		const el = document.getElementById(`kanban-col-${colId}`)
		if (container && el) {
			const targetLeft =
				el.offsetLeft - (container.clientWidth - el.offsetWidth) / 2
			container.scrollTo({
				left: Math.max(0, targetLeft),
				behavior: 'smooth',
			})
		}
	}

	function handleBoardScroll() {
		const el = mainRef.current
		if (!el) return
		const scrollLeft = el.scrollLeft
		const viewCenter = scrollLeft + el.clientWidth / 2

		let closestColId = cols[0]?.id || 'backlog'
		let minDistance = Infinity

		for (const c of cols) {
			const colEl = document.getElementById(`kanban-col-${c.id}`)
			if (colEl) {
				const colCenter = colEl.offsetLeft + colEl.offsetWidth / 2
				const distance = Math.abs(viewCenter - colCenter)
				if (distance < minDistance) {
					minDistance = distance
					closestColId = c.id
				}
			}
		}

		if (closestColId !== activeMobileColumn) {
			setActiveMobileColumn(closestColId)
		}
	}

	return (
		<div class='jk-board-wrap'>
			{/* Column Quick Navigation + Right-aligned Task Counter (always visible on Board) */}
			<nav
				class='jk-col-quicknav no-scrollbar'
				aria-label={t('arial_column_quick_nav')}
				data-testid='column-quick-nav'
			>
				<div class='jk-col-quicknav-strip'>
					{cols.map((c) => {
						const isSelected = activeMobileColumn === c.id
						const count = groupedTasks[c.id]?.length || 0
						return (
							<button
								key={c.id}
								type='button'
								onClick={() => scrollToColumn(c.id)}
								class='jk-filter-btn jk-state-btn jk-glass-cell'
								data-kind='state'
								data-glass-color={c.color || undefined}
								style={
									c.color
										? ({ '--glass-color': c.color } as Record<string, string>)
										: undefined
								}
								aria-pressed={isSelected}
								aria-label={tf('arial_scroll_to_column', {
									name: c.name,
									count,
								})}
								data-testid={`quick-nav-col-${c.id}`}
							>
								<span
									class='jk-state-orb'
									style={{ backgroundColor: c.color }}
									aria-hidden='true'
								/>
								<span>{c.name}</span>
							</button>
						)
					})}
				</div>

				<div class='jk-task-counter-cell' data-testid='board-task-counter'>
					{filteredTasks.value.length} / {tasks.value.length}
					<span class='jk-task-counter-unit'> {t('tasks')}</span>
				</div>
			</nav>

			{/* Board Columns: gapless horizontal scroll-snap */}
			<main
				ref={mainRef}
				onScroll={handleBoardScroll}
				class='jk-board'
				aria-label={t('arial_kanban_columns')}
			>
				{cols.map((col) => (
					<div key={col.id} class='jk-board-col-slot'>
						<Column
							column={col}
							tasks={groupedTasks[col.id] || []}
							onTaskDrop={handleTaskDrop}
							onDragStart={handleDragStart}
						/>
					</div>
				))}
			</main>
		</div>
	)
}
