import { Maximize2, Minimize2, X } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useMermaidDiagrams } from '../../hooks/useMermaidDiagrams'
import { navigateTo, navigateToCalendar } from '../../router'
import type { Task } from '../../schemas/models'
import {
	activeTab,
	activeTaskDetailId,
	activeTaskEditId,
	config,
	filters,
	mode,
	removeTask,
	tasks,
	upsertTask,
} from '../../state/store'
import { copyToClipboard } from '../../utils/clipboard'
import { countCriteria, setCriterionChecked } from '../../utils/criteria'
import { formatBrowserDateTime } from '../../utils/date'
import { t, tf, uiLocale } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'
import { PriorityBadge, TagBadge, TargetDateBadge } from '../common/Badge'
import { Modal } from '../common/Modal'

/**
 * Locally edited body: server-rendered body_html no longer matches, so drop it
 * and let the view fall back to plain text until the server re-renders.
 */
function withLocalBody(task: Task, body: string): Task {
	return { ...task, body, body_html: undefined, ...countCriteria(body) }
}

export function TaskDetailModal() {
	const taskId = activeTaskDetailId.value
	const liveTask = taskId ? tasks.value.find((t) => t.id === taskId) : undefined
	const [exitingTask, setExitingTask] = useState<Task | null>(null)

	useEffect(() => {
		if (liveTask) {
			setExitingTask(liveTask)
		}
	}, [liveTask])

	const displayTask = liveTask ?? exitingTask
	if (!displayTask) {
		return null
	}

	return (
		<TaskDetailDialog
			task={displayTask}
			open={Boolean(liveTask)}
			onExited={() => {
				if (!activeTaskDetailId.value) {
					setExitingTask(null)
				}
			}}
		/>
	)
}

function TaskDetailDialog({
	task,
	open,
	onExited,
}: {
	task: Task
	open: boolean
	onExited: () => void
}) {
	const isLive = mode.value === 'live'
	const cols = config.value.board.columns
	const locale = uiLocale()
	const [isDeleting, setIsDeleting] = useState(false)
	const [idCopied, setIdCopied] = useState(false)
	const bodyRef = useRef<HTMLDivElement>(null)

	function closeModal() {
		activeTaskDetailId.value = null
		if (activeTab.value === 'calendar') {
			navigateToCalendar()
			return
		}
		const activeMilestone = filters.value.selectedMilestone
		if (activeMilestone) {
			navigateTo(`milestone/${activeMilestone}`)
		} else {
			navigateTo('board')
		}
	}

	const currentColumn = cols.find((c) => c.id === task.status)
	const columnColor = currentColumn?.color || '#94a3b8'
	const editableStates = config.value.board?.editable_states || ['backlog']
	const isEditable = editableStates.includes(task.status)

	const [isEditingBody, setIsEditingBody] = useState(false)
	const [editedBody, setEditedBody] = useState(task.body || '')
	const [isSavingBody, setIsSavingBody] = useState(false)
	const [saveBodyError, setSaveBodyError] = useState<string | null>(null)

	const [noteInput, setNoteInput] = useState('')
	const [isAddingNote, setIsAddingNote] = useState(false)
	const [addNoteError, setAddNoteError] = useState<string | null>(null)
	const [isMaximized, setIsMaximized] = useState(false)

	useEffect(() => {
		setEditedBody(task.body || '')
		setIsEditingBody(false)
		setSaveBodyError(null)
		setNoteInput('')
		setAddNoteError(null)
		setIdCopied(false)
		setIsDeleting(false)
	}, [task.id, task.status])

	async function handleSaveBody() {
		setIsSavingBody(true)
		setSaveBodyError(null)

		const previousTask = task
		upsertTask(withLocalBody(task, editedBody))

		if (isLive) {
			try {
				const res = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ body: editedBody }),
				})
				if (!res.ok) {
					const data = await res.json().catch(() => ({}))
					throw new Error(data.error || `HTTP ${res.status}`)
				}
				const serverTask = await res.json()
				upsertTask(serverTask)
				setIsEditingBody(false)
			} catch (err) {
				upsertTask(previousTask)
				setSaveBodyError(err instanceof Error ? err.message : String(err))
			} finally {
				setIsSavingBody(false)
			}
		} else {
			setIsSavingBody(false)
			setIsEditingBody(false)
		}
	}

	async function handleAddNote() {
		if (!noteInput.trim()) return
		setIsAddingNote(true)
		setAddNoteError(null)

		if (isLive) {
			try {
				const res = await fetch(
					`/api/tasks/${encodeURIComponent(task.id)}/notes`,
					{
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ note: noteInput.trim() }),
					},
				)
				if (!res.ok) {
					const data = await res.json().catch(() => ({}))
					throw new Error(data.error || `HTTP ${res.status}`)
				}
				const serverTask = await res.json()
				upsertTask(serverTask)
				setNoteInput('')
			} catch (err) {
				setAddNoteError(err instanceof Error ? err.message : String(err))
			} finally {
				setIsAddingNote(false)
			}
		} else {
			const now = `${new Date()
				.toISOString()
				.replace('T', ' ')
				.substring(0, 16)} UTC`
			const noteBlock = `### [${now}]\n\n${noteInput.trim()}\n`
			let newBody = task.body || ''
			if (newBody.toLowerCase().includes('## notes')) {
				newBody = `${newBody.trimEnd()}\n\n${noteBlock}`
			} else {
				newBody = `${newBody.trimEnd()}\n\n## Notes\n\n${noteBlock}`
			}
			upsertTask(withLocalBody(task, newBody))
			setNoteInput('')
			setIsAddingNote(false)
		}
	}

	function openEditModal() {
		activeTaskEditId.value = task.id
		activeTaskDetailId.value = null
	}

	async function handleCopyId() {
		if (await copyToClipboard(task.id)) {
			setIdCopied(true)
			setTimeout(() => setIdCopied(false), 1500)
		}
	}

	async function handleDelete() {
		if (!confirm(tf('task_confirm_delete', { title: task.title }))) {
			return
		}
		setIsDeleting(true)
		if (!isLive) {
			removeTask(task.id)
			closeModal()
			setIsDeleting(false)
			return
		}

		try {
			const res = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
				method: 'DELETE',
			})
			if (!res.ok) {
				const data = await res.json().catch(() => ({}))
				throw new Error(data.error || `HTTP ${res.status}`)
			}
			removeTask(task.id)
			closeModal()
		} catch (err) {
			alert(
				tf('task_delete_failed', {
					error: err instanceof Error ? err.message : String(err),
				}),
			)
		} finally {
			setIsDeleting(false)
		}
	}

	async function toggleCheckbox(checkboxIndex: number, newChecked: boolean) {
		const newBody = setCriterionChecked(
			task.body || '',
			checkboxIndex,
			newChecked,
		)
		if (newBody === null) return

		// Optimistic: keep body_html so the clicked checkbox stays rendered in place
		const previousTask = task
		upsertTask({ ...task, body: newBody, ...countCriteria(newBody) })

		if (isLive) {
			try {
				const res = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ body: newBody }),
				})
				if (!res.ok) {
					throw new Error(`HTTP ${res.status}`)
				}
				const serverTask = await res.json()
				upsertTask(serverTask)
			} catch (err) {
				console.warn('Failed to toggle checkbox on server:', err)
				upsertTask(previousTask)
			}
		}
	}

	useEffect(() => {
		const el = bodyRef.current
		if (!el) return

		const handleClick = (e: MouseEvent) => {
			const target = e.target as HTMLElement | null
			if (!target) return
			const cb = target.closest(
				'input[type="checkbox"]',
			) as HTMLInputElement | null
			if (!cb) return

			const idxStr = cb.getAttribute('data-checkbox-index')
			if (!idxStr) return

			const idx = parseInt(idxStr, 10)
			if (idx > 0) {
				if (!isLive) {
					e.preventDefault()
					return
				}
				toggleCheckbox(idx, cb.checked)
			}
		}

		el.addEventListener('click', handleClick)
		return () => el.removeEventListener('click', handleClick)
	}, [isLive, task.id, task.body])

	// Render Mermaid diagrams within task body and re-render on theme change
	useMermaidDiagrams(bodyRef, [task.id, task.body_html, isEditingBody])

	return (
		<Modal
			open={open}
			onClose={closeModal}
			onExited={onExited}
			size='md'
			maximized={isMaximized}
			mobileSheet
			testId='task-detail-modal'
			boxTestId='task-detail-dialog-box'
			ariaLabel={tf('arial_task_details', { title: task.title })}
		>
			{/* Row 1: Flush Swiss metadata grid strip & window controls */}
			<div class='jk-task-detail-topbar'>
				<div class='jk-task-detail-meta-strip no-scrollbar'>
					<span
						class='jk-modal-cell jk-modal-status-cell'
						title={tf('task_column_badge', {
							column: currentColumn?.name || task.status,
						})}
					>
						<span
							class='jk-modal-status-dot'
							style={{ backgroundColor: columnColor }}
							aria-hidden='true'
						/>
						<span>{currentColumn?.name || task.status}</span>
					</span>

					<PriorityBadge
						priority={task.priority}
						variant='cell'
						className='jk-modal-cell'
					/>

					{task.total_criteria !== undefined && task.total_criteria > 0 && (
						<span
							class='jk-modal-cell jk-mono'
							title={t('arial_criteria_progress')}
						>
							{tf('task_criteria_done', {
								completed: task.completed_criteria ?? 0,
								total: task.total_criteria,
							})}
						</span>
					)}

					{task.milestone && (
						<button
							type='button'
							onClick={() => navigateTo(`milestone/${task.milestone}`)}
							class='jk-modal-cell jk-modal-cell-btn jk-glass-cell'
							title={tf('arial_filter_by_milestone', {
								milestone: task.milestone,
							})}
							aria-label={tf('arial_go_to_milestone', {
								milestone: task.milestone,
							})}
							data-testid='task-modal-milestone-badge'
						>
							{task.milestone}
						</button>
					)}

					{task.target_at && (
						<TargetDateBadge
							targetAt={task.target_at}
							status={task.status}
							variant='cell'
							className='jk-modal-cell'
						/>
					)}
				</div>

				<button
					type='button'
					onClick={handleCopyId}
					class='jk-copy-id jk-task-detail-copy'
					title={idCopied ? t('arial_id_copied') : t('arial_click_to_copy_id')}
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

				<div class='jk-task-detail-controls'>
					<button
						type='button'
						onClick={() => setIsMaximized(!isMaximized)}
						class='jk-modal-win-btn jk-modal-maximize-btn jk-glass-cell'
						title={
							isMaximized ? t('arial_restore_size') : t('arial_expand_modal')
						}
						aria-label={
							isMaximized ? t('arial_restore_size') : t('arial_maximize_modal')
						}
						data-testid='task-modal-maximize-btn'
					>
						{isMaximized ? (
							<Minimize2 class='jk-icon-md' aria-hidden='true' />
						) : (
							<Maximize2 class='jk-icon-md' aria-hidden='true' />
						)}
					</button>

					<button
						type='button'
						onClick={closeModal}
						class='jk-modal-win-btn jk-glass-cell'
						aria-label={t('arial_close_task_details')}
						data-testid='modal-close-button'
					>
						<X class='jk-icon-md' aria-hidden='true' />
					</button>
				</div>
			</div>

			{/* Row 2: Clean canvas title band */}
			<div class='jk-task-detail-titlebar'>
				<h2 class='jk-dialog-title'>{task.title}</h2>
			</div>

			{/* Row 3: Flush lowercase tags strip */}
			{task.tags && task.tags.length > 0 && (
				<div class='jk-task-detail-tags no-scrollbar'>
					{task.tags.map((tag) => (
						<TagBadge
							key={tag}
							tag={tag}
							variant='cell'
							className='jk-modal-tag-cell'
						/>
					))}
				</div>
			)}

			{/* Scrollable Body with edge-to-edge horizontal dividers */}
			<div class='jk-dialog-body jk-task-detail-body'>
				{task.summary && (
					<div class='jk-task-detail-section'>
						<p class='jk-muted'>{task.summary}</p>
					</div>
				)}

				{(task.created_at || task.changed_at || task.target_at) && (
					<div class='jk-task-detail-timestamps' data-testid='task-timestamps'>
						{task.created_at && (
							<span class='jk-modal-ts-cell' data-testid='task-created-at'>
								{t('task_created_label')}{' '}
								<span class='jk-mono jk-muted'>
									{formatBrowserDateTime(task.created_at, locale)}
								</span>
							</span>
						)}
						{task.changed_at && (
							<span class='jk-modal-ts-cell' data-testid='task-changed-at'>
								{t('task_updated_label')}{' '}
								<span class='jk-mono jk-muted'>
									{formatBrowserDateTime(task.changed_at, locale)}
								</span>
							</span>
						)}
						{task.target_at && (
							<span class='jk-modal-ts-cell' data-testid='task-target-at'>
								{t('task_target_label')}{' '}
								<span class='jk-mono jk-muted'>
									{formatBrowserDateTime(task.target_at, locale)}
								</span>
							</span>
						)}
					</div>
				)}

				<div class='jk-task-detail-bar'>
					<span class='jk-section-label jk-task-detail-bar-label'>
						{t('task_specification')}
					</span>
					{isEditable && (
						<button
							type='button'
							onClick={() => {
								if (isEditingBody) {
									setEditedBody(task.body || '')
								}
								setIsEditingBody(!isEditingBody)
								setSaveBodyError(null)
							}}
							class='jk-modal-bar-btn jk-glass-cell'
							aria-label={
								isEditingBody
									? t('arial_cancel_edit_spec')
									: t('arial_edit_spec')
							}
						>
							{isEditingBody ? t('cancel') : t('task_edit_spec')}
						</button>
					)}
				</div>

				<div class='jk-task-detail-prose-wrap'>
					{isEditable && isEditingBody ? (
						<div class='jk-flex-col jk-gap-2'>
							{saveBodyError && (
								<div class='jk-alert' data-variant='danger' role='alert'>
									<span>{saveBodyError}</span>
								</div>
							)}
							<textarea
								id='task-body-editor'
								name='body'
								value={editedBody}
								onInput={(e) =>
									setEditedBody((e.target as HTMLTextAreaElement).value)
								}
								rows={8}
								class='jk-textarea jk-mono'
								placeholder={t('task_spec_placeholder')}
								data-testid='task-body-editor'
								aria-label={t('arial_spec_editor')}
							/>
							<div
								class='jk-flex jk-gap-2'
								style={{ justifyContent: 'flex-end' }}
							>
								<button
									type='button'
									onClick={() => {
										setEditedBody(task.body || '')
										setIsEditingBody(false)
										setSaveBodyError(null)
									}}
									class='jk-btn'
									data-variant='ghost'
									data-size='xs'
								>
									{t('cancel')}
								</button>
								<button
									type='button'
									onClick={handleSaveBody}
									disabled={isSavingBody}
									class='jk-btn'
									data-variant='primary'
									data-size='xs'
									data-testid='save-body-button'
								>
									{isSavingBody ? t('saving') : t('task_save_spec')}
								</button>
							</div>
						</div>
					) : task.body_html ? (
						<div
							ref={bodyRef}
							class='prose prose-sm'
							dangerouslySetInnerHTML={{ __html: task.body_html }}
						/>
					) : task.body && task.body.trim() !== '' ? (
						<div ref={bodyRef} class='prose prose-sm'>
							<p style={{ whiteSpace: 'pre-wrap' }}>{task.body}</p>
						</div>
					) : (
						<p class='jk-subtle' style={{ fontStyle: 'italic' }}>
							{t('task_no_body')}
						</p>
					)}
				</div>

				{!isEditable && (
					<div class='jk-task-detail-note' data-testid='add-note-section'>
						<div class='jk-flex jk-items-center jk-justify-between jk-gap-2 jk-wrap'>
							<span class='jk-section-label'>{t('task_add_note')}</span>
							<span class='jk-field-hint'>{t('task_note_hint')}</span>
						</div>
						{addNoteError && (
							<div class='jk-alert' data-variant='danger' role='alert'>
								<span>{addNoteError}</span>
							</div>
						)}
						<textarea
							id='task-note-input'
							name='note'
							value={noteInput}
							onInput={(e) =>
								setNoteInput((e.target as HTMLTextAreaElement).value)
							}
							rows={3}
							class='jk-textarea jk-mono'
							placeholder={t('task_note_placeholder')}
							data-testid='add-note-input'
							aria-label={t('arial_add_note_input')}
						/>
						<div class='jk-flex' style={{ justifyContent: 'flex-end' }}>
							<button
								type='button'
								onClick={handleAddNote}
								disabled={isAddingNote || !noteInput.trim()}
								class='jk-btn'
								data-variant='primary'
								data-size='xs'
								data-testid='add-note-button'
							>
								{isAddingNote ? t('task_adding_note') : t('task_add_note')}
							</button>
						</div>
					</div>
				)}

				{task.dependencies && task.dependencies.length > 0 && (
					<div class='jk-task-detail-deps'>
						<div class='jk-task-detail-bar jk-task-detail-bar-top'>
							<h3 class='jk-section-label jk-task-detail-bar-label'>
								{tf('task_dependencies_count', {
									count: task.dependencies.length,
								})}
							</h3>
						</div>
						<ul class='jk-dep-list'>
							{task.dependencies.map((depId) => {
								const dep = tasks.value.find((t) => t.id === depId)
								const isDone = isDoneStatus(dep?.status)
								return (
									<li key={depId} class='jk-dep-item'>
										<div class='jk-dep-dot-cell'>
											<span
												class='jk-dot'
												data-status={isDone ? 'success' : 'warning'}
												aria-hidden='true'
											/>
										</div>
										<button
											type='button'
											onClick={() => {
												activeTaskDetailId.value = depId
											}}
											class='jk-dep-title-btn jk-glass-cell'
											aria-label={tf('arial_open_dependency', {
												title: dep?.title || depId,
											})}
										>
											<span class='jk-truncate'>{dep ? dep.title : depId}</span>
										</button>
										<span class='jk-dep-status-cell'>
											{dep ? dep.status : t('task_dependency_missing')}
										</span>
									</li>
								)
							})}
						</ul>
					</div>
				)}
			</div>

			{isLive && (
				<div class='jk-task-detail-footer'>
					<button
						type='button'
						onClick={handleDelete}
						disabled={isDeleting}
						class='jk-modal-footer-btn jk-modal-footer-danger jk-glass-cell'
						data-glass-color='var(--status-danger)'
						style={
							{
								'--glass-color': 'var(--status-danger)',
							} as Record<string, string>
						}
						aria-label={t('arial_delete_task')}
					>
						{isDeleting ? t('task_deleting') : t('task_delete')}
					</button>

					<button
						type='button'
						onClick={openEditModal}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						aria-label={t('arial_edit_task')}
						data-testid='edit-task-button'
					>
						{t('task_edit')}
					</button>
				</div>
			)}
		</Modal>
	)
}
