import { Maximize2, Minimize2, X } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { navigateTo, navigateToCalendar } from '../../router'
import type { Task } from '../../schemas/models'
import {
	activeTab,
	activeTaskDetailId,
	config,
	decisionsLinkedTo,
	filters,
	mode,
	removeTask,
	setActiveTaskDetailId,
	setActiveTaskEditId,
	tasks,
	upsertTask,
} from '../../state/store'
import { isDarkTheme } from '../../state/theme'
import { getTransport } from '../../transport'
import { CopyIdButton } from '../../ui/CopyButton'
import { MarkdownContent } from '../../ui/MarkdownContent'
import { countCriteria, setCriterionChecked } from '../../utils/criteria'
import { formatBrowserDateTime } from '../../utils/date'
import { t, tf, uiLocale } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'
import { PriorityBadge, TagBadge, TargetDateBadge } from '../common/Badge'
import { Modal } from '../common/Modal'
import { DecisionStatusBadge } from '../decisions/DecisionStatusBadge'

/**
 * Locally edited body: server-rendered body_html no longer matches, so drop it
 * and let the view fall back to plain text until the server re-renders.
 */
function withLocalBody(task: Task, body: string): Task {
	return { ...task, body, body_html: undefined, ...countCriteria(body) }
}

export function TaskDetailModal() {
	const liveTask = createMemo(() => {
		const id = activeTaskDetailId()
		return id ? tasks().find((item) => item.id === id) : undefined
	})
	const [exitingTask, setExitingTask] = createSignal<Task | null>(null)

	createEffect(
		() => liveTask(),
		(task) => {
			if (task) {
				setExitingTask(task)
			}
		},
	)

	const displayTask = createMemo(() => liveTask() ?? exitingTask())

	return (
		<Show when={displayTask()}>
			{(task) => (
				<TaskDetailDialog
					task={task()}
					open={Boolean(liveTask())}
					onExited={() => {
						if (!activeTaskDetailId()) {
							setExitingTask(null)
						}
					}}
				/>
			)}
		</Show>
	)
}

function TaskDetailDialog(props: {
	task: Task
	open: boolean
	onExited: () => void
}) {
	const isLive = () => mode() === 'live'
	const locale = createMemo(() => uiLocale())

	const currentColumn = createMemo(() =>
		config().board.columns.find((c) => c.id === props.task.status),
	)
	const columnColor = () => currentColumn()?.color || '#94a3b8'
	const isEditable = createMemo(() => {
		const editableStates = config().board?.editable_states || ['backlog']
		return editableStates.includes(props.task.status)
	})

	const [isDeleting, setIsDeleting] = createSignal(false)
	const [isEditingBody, setIsEditingBody] = createSignal(false)
	const [editedBody, setEditedBody] = createSignal('')
	const [isSavingBody, setIsSavingBody] = createSignal(false)
	const [saveBodyError, setSaveBodyError] = createSignal<string | null>(null)

	const [noteInput, setNoteInput] = createSignal('')
	const [isAddingNote, setIsAddingNote] = createSignal(false)
	const [addNoteError, setAddNoteError] = createSignal<string | null>(null)
	const [isMaximized, setIsMaximized] = createSignal(false)

	let lastTaskKey = ''
	createEffect(
		() => [props.task.id, props.task.status, props.task.body || ''] as const,
		([id, status, body]) => {
			const key = `${id}\0${status}`
			if (key === lastTaskKey) return
			lastTaskKey = key
			setEditedBody(body)
			setIsEditingBody(false)
			setSaveBodyError(null)
			setNoteInput('')
			setAddNoteError(null)
			setIsDeleting(false)
		},
	)

	function closeModal() {
		setActiveTaskDetailId(null)
		const tab = activeTab()
		if (tab === 'calendar') {
			navigateToCalendar()
			return
		}
		if (tab !== 'board') {
			return
		}
		const activeMilestone = filters().selectedMilestone
		if (activeMilestone) {
			navigateTo(`milestone/${activeMilestone}`)
		} else {
			navigateTo('board')
		}
	}

	async function handleSaveBody() {
		setIsSavingBody(true)
		setSaveBodyError(null)

		const task = props.task
		const draft = editedBody()
		const previousTask = task
		upsertTask(withLocalBody(task, draft))

		if (isLive()) {
			try {
				const res = await getTransport().request<Task & { error?: string }>(
					'PUT',
					`/api/tasks/${encodeURIComponent(task.id)}`,
					{ body: draft },
				)
				if (!res.ok) {
					throw new Error(res.data?.error || `HTTP ${res.status}`)
				}
				upsertTask(res.data)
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
		const trimmed = noteInput().trim()
		if (!trimmed) return
		setIsAddingNote(true)
		setAddNoteError(null)

		const task = props.task
		if (isLive()) {
			try {
				const res = await getTransport().request<Task & { error?: string }>(
					'POST',
					`/api/tasks/${encodeURIComponent(task.id)}/notes`,
					{ note: trimmed },
				)
				if (!res.ok) {
					throw new Error(res.data?.error || `HTTP ${res.status}`)
				}
				upsertTask(res.data)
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
			const noteBlock = `### [${now}]\n\n${trimmed}\n`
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
		setActiveTaskEditId(props.task.id)
		setActiveTaskDetailId(null)
	}

	async function handleDelete() {
		const task = props.task
		if (!confirm(tf('task_confirm_delete', { title: task.title }))) {
			return
		}
		setIsDeleting(true)
		if (!isLive()) {
			removeTask(task.id)
			closeModal()
			setIsDeleting(false)
			return
		}

		try {
			const res = await getTransport().request<{ error?: string }>(
				'DELETE',
				`/api/tasks/${encodeURIComponent(task.id)}`,
			)
			if (!res.ok) {
				throw new Error(res.data?.error || `HTTP ${res.status}`)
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
		const task = props.task
		const newBody = setCriterionChecked(
			task.body || '',
			checkboxIndex,
			newChecked,
		)
		if (newBody === null) return

		// Optimistic: keep body_html so the clicked checkbox stays rendered in place
		const previousTask = task
		upsertTask({ ...task, body: newBody, ...countCriteria(newBody) })

		if (isLive()) {
			try {
				const res = await getTransport().request<Task>(
					'PUT',
					`/api/tasks/${encodeURIComponent(task.id)}`,
					{ body: newBody },
				)
				if (!res.ok) {
					throw new Error(`HTTP ${res.status}`)
				}
				upsertTask(res.data)
			} catch (err) {
				console.warn('Failed to toggle checkbox on server:', err)
				upsertTask(previousTask)
			}
		}
	}

	function handleProseClick(e: MouseEvent) {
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
			if (!isLive()) {
				e.preventDefault()
				return
			}
			void toggleCheckbox(idx, cb.checked)
		}
	}

	const hasBodyContent = createMemo(
		() =>
			Boolean(props.task.body_html)
			|| Boolean(props.task.body && props.task.body.trim() !== ''),
	)

	const linkedDecisions = createMemo(() =>
		decisionsLinkedTo('task', props.task.id),
	)

	return (
		<Modal
			open={props.open}
			onClose={closeModal}
			onExited={() => props.onExited()}
			size='md'
			maximized={isMaximized()}
			mobileSheet
			testId='task-detail-modal'
			boxTestId='task-detail-dialog-box'
			ariaLabel={tf('arial_task_details', { title: props.task.title })}
		>
			{/* Row 1: Flush Swiss metadata grid strip & window controls */}
			<div class='jk-task-detail-topbar'>
				<div class='jk-task-detail-meta-strip no-scrollbar'>
					<span
						class='jk-modal-cell jk-modal-status-cell'
						title={tf('task_column_badge', {
							column: currentColumn()?.name || props.task.status,
						})}
					>
						<span
							class='jk-modal-status-dot'
							style={{ 'background-color': columnColor() }}
							aria-hidden='true'
						/>
						<span>{currentColumn()?.name || props.task.status}</span>
					</span>

					<PriorityBadge
						priority={props.task.priority}
						variant='cell'
						className='jk-modal-cell'
					/>

					<Show
						when={
							props.task.total_criteria !== undefined
							&& props.task.total_criteria > 0
						}
					>
						<span
							class='jk-modal-cell jk-mono'
							title={t('arial_criteria_progress')}
						>
							{tf('task_criteria_done', {
								completed: props.task.completed_criteria ?? 0,
								total: props.task.total_criteria ?? 0,
							})}
						</span>
					</Show>

					<Show when={props.task.milestone}>
						{(milestone) => (
							<button
								type='button'
								onClick={() => navigateTo(`milestone/${milestone()}`)}
								class='jk-modal-cell jk-modal-cell-btn jk-glass-cell'
								title={tf('arial_filter_by_milestone', {
									milestone: milestone(),
								})}
								aria-label={tf('arial_go_to_milestone', {
									milestone: milestone(),
								})}
								data-testid='task-modal-milestone-badge'
							>
								{milestone()}
							</button>
						)}
					</Show>

					<Show when={props.task.target_at}>
						{(targetAt) => (
							<TargetDateBadge
								targetAt={targetAt()}
								status={props.task.status}
								variant='cell'
								className='jk-modal-cell'
							/>
						)}
					</Show>
				</div>

				<CopyIdButton
					value={props.task.id}
					copiedText={t('id_copied')}
					title={t('arial_click_to_copy_id')}
					copiedTitle={t('arial_id_copied')}
					ariaLabel={tf('arial_copy_task_id', { id: props.task.id })}
					className='jk-task-detail-copy'
					resetKey={`${props.task.id}\0${props.task.status}`}
				/>

				<div class='jk-task-detail-controls'>
					<button
						type='button'
						onClick={() => setIsMaximized((prev) => !prev)}
						class='jk-modal-win-btn jk-modal-maximize-btn jk-glass-cell'
						title={
							isMaximized() ? t('arial_restore_size') : t('arial_expand_modal')
						}
						aria-label={
							isMaximized()
								? t('arial_restore_size')
								: t('arial_maximize_modal')
						}
						data-testid='task-modal-maximize-btn'
					>
						<Show
							when={isMaximized()}
							fallback={<Maximize2 class='jk-icon-md' aria-hidden='true' />}
						>
							<Minimize2 class='jk-icon-md' aria-hidden='true' />
						</Show>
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
				<h2 class='jk-dialog-title'>{props.task.title}</h2>
			</div>

			{/* Row 3: Flush lowercase tags strip */}
			<Show when={props.task.tags && props.task.tags.length > 0}>
				<div class='jk-task-detail-tags no-scrollbar'>
					<For each={props.task.tags}>
						{(tag) => (
							<TagBadge
								tag={tag}
								variant='cell'
								className='jk-modal-tag-cell'
							/>
						)}
					</For>
				</div>
			</Show>

			{/* Scrollable Body with edge-to-edge horizontal dividers */}
			<div class='jk-dialog-body jk-task-detail-body'>
				<Show when={props.task.summary}>
					{(summary) => (
						<div class='jk-task-detail-section'>
							<p class='jk-muted'>{summary()}</p>
						</div>
					)}
				</Show>

				<Show
					when={
						props.task.created_at
						|| props.task.changed_at
						|| props.task.target_at
					}
				>
					<div class='jk-task-detail-timestamps' data-testid='task-timestamps'>
						<Show when={props.task.created_at}>
							{(createdAt) => (
								<span class='jk-modal-ts-cell' data-testid='task-created-at'>
									{t('task_created_label')}{' '}
									<span class='jk-mono jk-muted'>
										{formatBrowserDateTime(createdAt(), locale())}
									</span>
								</span>
							)}
						</Show>
						<Show when={props.task.changed_at}>
							{(changedAt) => (
								<span class='jk-modal-ts-cell' data-testid='task-changed-at'>
									{t('task_updated_label')}{' '}
									<span class='jk-mono jk-muted'>
										{formatBrowserDateTime(changedAt(), locale())}
									</span>
								</span>
							)}
						</Show>
						<Show when={props.task.target_at}>
							{(targetAt) => (
								<span class='jk-modal-ts-cell' data-testid='task-target-at'>
									{t('task_target_label')}{' '}
									<span class='jk-mono jk-muted'>
										{formatBrowserDateTime(targetAt(), locale())}
									</span>
								</span>
							)}
						</Show>
					</div>
				</Show>

				<div class='jk-task-detail-bar'>
					<span class='jk-section-label jk-task-detail-bar-label'>
						{t('task_specification')}
					</span>
					<Show when={isEditable()}>
						<button
							type='button'
							onClick={() => {
								setEditedBody(props.task.body || '')
								setIsEditingBody((prev) => !prev)
								setSaveBodyError(null)
							}}
							class='jk-modal-bar-btn jk-glass-cell'
							title={
								isEditingBody()
									? t('arial_cancel_edit_spec')
									: t('arial_edit_spec')
							}
						>
							{isEditingBody() ? t('cancel') : t('task_edit_spec')}
						</button>
					</Show>
				</div>

				<div class='jk-task-detail-prose-wrap'>
					<Show
						when={isEditable() && isEditingBody()}
						fallback={
							<Show
								when={hasBodyContent()}
								fallback={
									<p class='jk-subtle' style={{ 'font-style': 'italic' }}>
										{t('task_no_body')}
									</p>
								}
							>
								<MarkdownContent
									html={props.task.body_html}
									fallbackText={props.task.body}
									isDark={isDarkTheme()}
									onClick={handleProseClick}
								/>
							</Show>
						}
					>
						<div class='jk-flex-col jk-gap-2'>
							<Show when={saveBodyError()}>
								{(err) => (
									<div class='jk-alert' data-variant='danger' role='alert'>
										<span>{err()}</span>
									</div>
								)}
							</Show>
							<textarea
								id='task-body-editor'
								name='body'
								value={editedBody()}
								onInput={(e) => setEditedBody(e.currentTarget.value)}
								rows={8}
								class='jk-textarea jk-mono'
								placeholder={t('task_spec_placeholder')}
								data-testid='task-body-editor'
								aria-label={t('arial_spec_editor')}
							/>
							<div
								class='jk-flex jk-gap-2'
								style={{ 'justify-content': 'flex-end' }}
							>
								<button
									type='button'
									onClick={() => {
										setEditedBody(props.task.body || '')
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
									disabled={isSavingBody()}
									class='jk-btn'
									data-variant='primary'
									data-size='xs'
									data-testid='save-body-button'
								>
									{isSavingBody() ? t('saving') : t('task_save_spec')}
								</button>
							</div>
						</div>
					</Show>
				</div>

				<Show when={!isEditable()}>
					<div class='jk-task-detail-note' data-testid='add-note-section'>
						<div class='jk-flex jk-items-center jk-justify-between jk-gap-2 jk-wrap'>
							<span class='jk-section-label'>{t('task_add_note')}</span>
							<span class='jk-field-hint'>{t('task_note_hint')}</span>
						</div>
						<Show when={addNoteError()}>
							{(err) => (
								<div class='jk-alert' data-variant='danger' role='alert'>
									<span>{err()}</span>
								</div>
							)}
						</Show>
						<textarea
							id='task-note-input'
							name='note'
							value={noteInput()}
							onInput={(e) => setNoteInput(e.currentTarget.value)}
							rows={3}
							class='jk-textarea jk-mono'
							placeholder={t('task_note_placeholder')}
							data-testid='add-note-input'
							aria-label={t('arial_add_note_input')}
						/>
						<div class='jk-flex' style={{ 'justify-content': 'flex-end' }}>
							<button
								type='button'
								onClick={handleAddNote}
								disabled={isAddingNote() || !noteInput().trim()}
								class='jk-btn'
								data-variant='primary'
								data-size='xs'
								data-testid='add-note-button'
							>
								{isAddingNote() ? t('task_adding_note') : t('task_add_note')}
							</button>
						</div>
					</div>
				</Show>

				<Show
					when={props.task.dependencies && props.task.dependencies.length > 0}
				>
					<div class='jk-task-detail-deps'>
						<div class='jk-task-detail-bar jk-task-detail-bar-top'>
							<h3 class='jk-section-label jk-task-detail-bar-label'>
								{tf('task_dependencies_count', {
									count: props.task.dependencies.length,
								})}
							</h3>
						</div>
						<ul class='jk-dep-list'>
							<For each={props.task.dependencies}>
								{(depId) => {
									const dep = createMemo(() =>
										tasks().find((item) => item.id === depId),
									)
									const isDone = () => isDoneStatus(dep()?.status)
									return (
										<li class='jk-dep-item'>
											<div class='jk-dep-dot-cell'>
												<span
													class='jk-dot'
													data-status={isDone() ? 'success' : 'warning'}
													aria-hidden='true'
												/>
											</div>
											<button
												type='button'
												onClick={() => setActiveTaskDetailId(depId)}
												class='jk-dep-title-btn jk-glass-cell'
												aria-label={tf('arial_open_dependency', {
													title: dep()?.title || depId,
												})}
											>
												<span class='jk-truncate'>
													{dep() ? dep()?.title : depId}
												</span>
											</button>
											<span class='jk-dep-status-cell'>
												{dep() ? dep()?.status : t('task_dependency_missing')}
											</span>
										</li>
									)
								}}
							</For>
						</ul>
					</div>
				</Show>

				<Show when={linkedDecisions().length > 0}>
					<div
						class='jk-task-detail-decisions'
						data-testid='task-linked-decisions'
					>
						<div class='jk-task-detail-bar jk-task-detail-bar-top'>
							<h3 class='jk-section-label jk-task-detail-bar-label'>
								{t('decision_linked_decisions')}
							</h3>
						</div>
						<div class='jk-entity-decisions-chips'>
							<For each={linkedDecisions()} keyed={(d) => d.id}>
								{(dec) => (
									<button
										type='button'
										class='jk-decision-link-chip jk-glass-cell'
										onClick={() => {
											setActiveTaskDetailId(null)
											navigateTo(`decision/${dec().id}`)
										}}
										title={tf('arial_open_decision', { title: dec().title })}
										data-testid={`task-linked-decision-${dec().id}`}
									>
										<DecisionStatusBadge status={dec().status} />
										<span class='jk-truncate'>{dec().title}</span>
									</button>
								)}
							</For>
						</div>
					</div>
				</Show>
			</div>

			<Show when={isLive()}>
				<div class='jk-task-detail-footer'>
					<button
						type='button'
						onClick={handleDelete}
						disabled={isDeleting()}
						class='jk-modal-footer-btn jk-modal-footer-danger jk-glass-cell'
						data-glass-color='var(--status-danger)'
						style={{ '--glass-color': 'var(--status-danger)' }}
						aria-label={t('arial_delete_task')}
					>
						{isDeleting() ? t('task_deleting') : t('task_delete')}
					</button>

					<button
						type='button'
						onClick={openEditModal}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						title={t('arial_edit_task')}
						data-testid='edit-task-button'
					>
						{t('task_edit')}
					</button>
				</div>
			</Show>
		</Modal>
	)
}
