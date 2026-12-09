import { X } from 'lucide-preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Priority, Task } from '../../schemas/models'
import {
	activeTaskDetailId,
	activeTaskEditId,
	config,
	configuredPriorities,
	milestones,
	mode,
	tasks,
	upsertTask,
} from '../../state/store'
import { countCriteria } from '../../utils/criteria'
import { t, tf } from '../../utils/i18n'
import { saveTask } from '../../utils/taskApi'
import { Modal } from '../common/Modal'

function formatForDatetimeLocal(val?: string): string {
	if (!val) return ''
	const trimmed = val.trim()
	if (trimmed.length === 10) {
		return `${trimmed}T00:00`
	}
	if (trimmed.length >= 16) {
		return trimmed.slice(0, 16)
	}
	return trimmed
}

export function TaskEditModal() {
	const taskId = activeTaskEditId.value
	const liveTask = taskId ? tasks.value.find((t) => t.id === taskId) : undefined
	const [exitingTask, setExitingTask] = useState<Task | null>(null)
	const sessionRef = useRef(0)
	const prevKeyRef = useRef<string | null>(null)

	const currentKey = liveTask ? liveTask.id : null
	if (currentKey && currentKey !== prevKeyRef.current) {
		sessionRef.current += 1
	}
	prevKeyRef.current = currentKey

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
		<TaskEditDialog
			task={displayTask}
			open={Boolean(liveTask)}
			session={sessionRef.current}
			onExited={() => {
				if (!activeTaskEditId.value) {
					setExitingTask(null)
				}
			}}
		/>
	)
}

function TaskEditDialog({
	task,
	open,
	session,
	onExited,
}: {
	task: Task
	open: boolean
	session: number
	onExited: () => void
}) {
	const cols = config.value.board.columns
	const milestoneList = milestones.value
	const priorityList = configuredPriorities.value

	function closeModal() {
		activeTaskEditId.value = null
	}

	const editableStates = config.value.board?.editable_states || ['backlog']
	const isBodyEditable = editableStates.includes(task.status)

	const [title, setTitle] = useState(task.title)
	const [summary, setSummary] = useState(task.summary)
	const [status, setStatus] = useState(task.status)
	const [priority, setPriority] = useState<Priority>(task.priority)
	const [milestone, setMilestone] = useState(task.milestone || '')
	const [targetAt, setTargetAt] = useState(
		formatForDatetimeLocal(task.target_at),
	)
	const [tagsStr, setTagsStr] = useState((task.tags || []).join(', '))
	const [depsStr, setDepsStr] = useState((task.dependencies || []).join(', '))
	const [body, setBody] = useState(task.body || '')
	const [isSaving, setIsSaving] = useState(false)
	const [error, setError] = useState<string | null>(null)

	// Re-initialize form synchronously for every new task / open session
	useLayoutEffect(() => {
		setTitle(task.title)
		setSummary(task.summary)
		setStatus(task.status)
		setPriority(task.priority)
		setMilestone(task.milestone || '')
		setTargetAt(formatForDatetimeLocal(task.target_at))
		setTagsStr((task.tags || []).join(', '))
		setDepsStr((task.dependencies || []).join(', '))
		setBody(task.body || '')
		setIsSaving(false)
		setError(null)
	}, [session, task.id])

	const priorityColor = priorityList.find((p) => p.id === priority)?.color

	async function handleSubmit(e: Event) {
		e.preventDefault()
		if (!title.trim()) {
			setError(t('task_title_required'))
			return
		}
		if (!summary.trim()) {
			setError(t('task_summary_required'))
			return
		}

		setIsSaving(true)
		setError(null)

		const parsedTags = tagsStr
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean)

		const parsedDeps = depsStr
			.split(',')
			.map((d) => d.trim())
			.filter(Boolean)

		const payload = {
			title: title.trim(),
			summary: summary.trim(),
			status,
			priority,
			// '' clears the milestone; null would leave it unchanged on the server
			milestone: milestone.trim(),
			target_at: targetAt.trim() === '' ? '' : targetAt.trim(),
			tags: parsedTags,
			dependencies: parsedDeps,
			body: isBodyEditable ? body : task.body,
		}

		if (mode.value !== 'live') {
			const updatedTask: Task = {
				...task,
				title: title.trim(),
				summary: summary.trim(),
				status,
				priority,
				milestone: milestone.trim() === '' ? null : milestone.trim(),
				target_at: targetAt.trim() === '' ? '' : targetAt.trim(),
				changed_at: new Date().toISOString(),
				tags: parsedTags,
				dependencies: parsedDeps,
				body,
				// Server-rendered HTML is stale after a local edit
				body_html: body === task.body ? task.body_html : undefined,
				...countCriteria(body),
			}
			upsertTask(updatedTask)
			closeModal()
			activeTaskDetailId.value = updatedTask.id
			setIsSaving(false)
			return
		}

		try {
			const updatedTask = await saveTask(
				`/api/tasks/${encodeURIComponent(task.id)}`,
				'PUT',
				payload,
				milestoneList.find((m) => m.id === milestone)?.title ?? milestone,
			)
			upsertTask(updatedTask)
			closeModal()
			activeTaskDetailId.value = updatedTask.id
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err))
		} finally {
			setIsSaving(false)
		}
	}

	return (
		<Modal
			open={open}
			onClose={closeModal}
			onExited={onExited}
			size='md'
			mobileSheet
			testId='task-edit-modal'
			ariaLabel={tf('arial_edit_task_dialog', { title: task.title })}
		>
			<form onSubmit={handleSubmit} class='jk-dialog-form'>
				<div class='jk-modal-topbar'>
					<h2 class='jk-modal-topbar-title'>{t('task_edit')}</h2>
					<div class='jk-task-detail-controls'>
						<span class='jk-modal-cell jk-mono jk-subtle jk-modal-edit-id'>
							{task.id}
						</span>
						<button
							type='button'
							onClick={closeModal}
							class='jk-modal-win-btn jk-glass-cell'
							aria-label={t('arial_close_edit_modal')}
						>
							<X class='jk-icon-md' aria-hidden='true' />
						</button>
					</div>
				</div>

				<div class='jk-dialog-body jk-modal-grid-body'>
					{error && (
						<div class='jk-grid-alert' role='alert'>
							<span>{error}</span>
						</div>
					)}

					<div class='jk-grid-field'>
						<label for='task-edit-title' class='jk-grid-field-label'>
							<span>
								{t('task_field_title')} <span class='jk-required'>*</span>
							</span>
						</label>
						<input
							id='task-edit-title'
							type='text'
							value={title}
							onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
							class='jk-grid-field-control'
							required
							aria-label={t('arial_task_title')}
							data-testid='task-edit-title-input'
						/>
					</div>

					<div class='jk-grid-field'>
						<label for='task-edit-summary' class='jk-grid-field-label'>
							<span>
								{t('task_field_summary')} <span class='jk-required'>*</span>
							</span>
						</label>
						<textarea
							id='task-edit-summary'
							value={summary}
							onInput={(e) =>
								setSummary((e.target as HTMLTextAreaElement).value)
							}
							class='jk-grid-field-control'
							rows={2}
							required
							aria-label={t('arial_task_summary')}
							data-testid='task-edit-summary-input'
						/>
					</div>

					<div class='jk-grid-form-4'>
						<div class='jk-grid-field'>
							<label for='task-edit-status' class='jk-grid-field-label'>
								{t('task_field_column')}
							</label>
							<select
								id='task-edit-status'
								value={status}
								onChange={(e) =>
									setStatus((e.target as HTMLSelectElement).value)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_select_column')}
							>
								{cols.map((c) => (
									<option key={c.id} value={c.id}>
										{c.name}
									</option>
								))}
							</select>
						</div>

						<div class='jk-grid-field'>
							<label for='task-edit-priority' class='jk-grid-field-label'>
								<span>{t('task_field_priority')}</span>
								{priorityColor && (
									<span
										class='jk-priority-swatch'
										style={{ backgroundColor: priorityColor }}
										aria-hidden='true'
									/>
								)}
							</label>
							<select
								id='task-edit-priority'
								value={priority}
								onChange={(e) =>
									setPriority((e.target as HTMLSelectElement).value as Priority)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_select_priority')}
							>
								{priorityList.map((p) => (
									<option key={p.id} value={p.id}>
										{p.name}
									</option>
								))}
							</select>
						</div>

						<div class='jk-grid-field'>
							<label for='task-edit-milestone' class='jk-grid-field-label'>
								{t('task_field_milestone')}
							</label>
							<select
								id='task-edit-milestone'
								data-testid='task-edit-milestone-select'
								value={milestone}
								onChange={(e) =>
									setMilestone((e.target as HTMLSelectElement).value)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_select_milestone')}
							>
								<option value=''>{t('none')}</option>
								{milestoneList.map((m) => (
									<option key={m.id} value={m.id}>
										{m.title}
									</option>
								))}
							</select>
						</div>

						<div class='jk-grid-field'>
							<label for='task-edit-target-at' class='jk-grid-field-label'>
								{t('task_field_target_at')}
							</label>
							<input
								id='task-edit-target-at'
								type='datetime-local'
								value={targetAt}
								onInput={(e) =>
									setTargetAt((e.target as HTMLInputElement).value)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_target_at')}
								data-testid='task-edit-target-at-input'
							/>
						</div>
					</div>

					<div class='jk-grid-form-2'>
						<div class='jk-grid-field'>
							<label for='task-edit-tags' class='jk-grid-field-label'>
								{t('task_field_tags')}
							</label>
							<input
								id='task-edit-tags'
								type='text'
								value={tagsStr}
								onInput={(e) =>
									setTagsStr((e.target as HTMLInputElement).value)
								}
								placeholder='frontend, ui/ux, api'
								class='jk-grid-field-control'
								aria-label={t('arial_task_tags')}
							/>
						</div>

						<div class='jk-grid-field'>
							<label for='task-edit-deps' class='jk-grid-field-label'>
								{t('task_field_dependencies')}
							</label>
							<input
								id='task-edit-deps'
								type='text'
								value={depsStr}
								onInput={(e) =>
									setDepsStr((e.target as HTMLInputElement).value)
								}
								placeholder='260901-task-a, 260901-task-b'
								class='jk-grid-field-control jk-mono'
								aria-label={t('arial_task_dependencies')}
							/>
						</div>
					</div>

					<div class='jk-grid-field jk-grid-field-grow'>
						<div class='jk-grid-field-label'>
							<label for='task-edit-body'>{t('task_field_body')}</label>
							{!isBodyEditable && (
								<span class='jk-warning-text'>
									{tf('task_body_locked', { status: task.status })}
								</span>
							)}
						</div>
						<textarea
							id='task-edit-body'
							value={body}
							disabled={!isBodyEditable}
							onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)}
							class='jk-grid-field-control jk-mono'
							rows={6}
							placeholder={t('task_edit_body_placeholder')}
							aria-label={t('arial_task_body')}
						/>
					</div>
				</div>

				<div class='jk-task-detail-footer'>
					<button
						type='button'
						onClick={closeModal}
						disabled={isSaving}
						class='jk-modal-footer-btn jk-modal-footer-cancel jk-glass-cell'
						aria-label={t('arial_cancel_editing')}
					>
						{t('cancel')}
					</button>
					<button
						type='submit'
						disabled={isSaving}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						aria-label={t('arial_save_changes')}
						data-testid='save-task-button'
					>
						{isSaving ? t('saving') : t('task_save_changes')}
					</button>
				</div>
			</form>
		</Modal>
	)
}
