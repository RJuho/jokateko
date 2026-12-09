import { X } from 'lucide-preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Priority, Task } from '../../schemas/models'
import {
	activeTaskDetailId,
	config,
	configuredPriorities,
	createTaskInitialColumnId,
	createTaskInitialTargetDate,
	isCreateTaskModalOpen,
	milestones,
	mode,
	upsertTask,
} from '../../state/store'
import { countCriteria } from '../../utils/criteria'
import { t } from '../../utils/i18n'
import { saveTask } from '../../utils/taskApi'
import { Modal } from '../common/Modal'

export function CreateTaskModal() {
	const isOpen = isCreateTaskModalOpen.value
	const [mounted, setMounted] = useState(isOpen)
	const sessionRef = useRef(0)
	const prevOpenRef = useRef(false)

	if (isOpen && !prevOpenRef.current) {
		sessionRef.current += 1
	}
	prevOpenRef.current = isOpen

	useEffect(() => {
		if (isOpen) {
			setMounted(true)
		}
	}, [isOpen])

	if (!isOpen && !mounted) {
		return null
	}

	return (
		<CreateTaskDialog
			open={isOpen}
			session={sessionRef.current}
			onExited={() => {
				if (!isCreateTaskModalOpen.value) {
					setMounted(false)
				}
			}}
		/>
	)
}

function CreateTaskDialog({
	open,
	session,
	onExited,
}: {
	open: boolean
	session: number
	onExited: () => void
}) {
	const cols = config.value.board.columns
	const milestoneList = milestones.value
	const priorityList = configuredPriorities.value

	function getDefaultStatus() {
		return (
			createTaskInitialColumnId.value
			|| config.value.board.default_create_state
			|| cols[0]?.id
			|| 'backlog'
		)
	}

	function closeModal() {
		createTaskInitialColumnId.value = null
		createTaskInitialTargetDate.value = null
		isCreateTaskModalOpen.value = false
	}

	const [title, setTitle] = useState('')
	const [summary, setSummary] = useState('')
	const [status, setStatus] = useState(getDefaultStatus)
	const [priority, setPriority] = useState<Priority>('medium')
	const [milestone, setMilestone] = useState('')
	const [targetAt, setTargetAt] = useState(
		createTaskInitialTargetDate.value || '',
	)
	const [tagsStr, setTagsStr] = useState('')
	const [depsStr, setDepsStr] = useState('')
	const [body, setBody] = useState('')
	const [isSaving, setIsSaving] = useState(false)
	const [error, setError] = useState<string | null>(null)

	// Reset form synchronously whenever a new open session begins
	useLayoutEffect(() => {
		setTitle('')
		setSummary('')
		setStatus(getDefaultStatus())
		setPriority('medium')
		setMilestone('')
		setTargetAt(createTaskInitialTargetDate.value || '')
		setTagsStr('')
		setDepsStr('')
		setBody('')
		setIsSaving(false)
		setError(null)
	}, [session])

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
			milestone: milestone.trim() === '' ? undefined : milestone.trim(),
			target_at: targetAt.trim() === '' ? undefined : targetAt.trim(),
			tags: parsedTags,
			dependencies: parsedDeps,
			body,
		}

		if (mode.value !== 'live') {
			const now = new Date().toISOString()
			const createdTask: Task = {
				id: `task-${Date.now().toString(36)}`,
				title: title.trim(),
				summary: summary.trim(),
				status,
				priority,
				milestone: milestone.trim() === '' ? undefined : milestone.trim(),
				target_at: targetAt.trim() === '' ? undefined : targetAt.trim(),
				tags: parsedTags,
				dependencies: parsedDeps,
				body,
				...countCriteria(body),
				created_at: now,
				changed_at: now,
			}
			upsertTask(createdTask)
			closeModal()
			activeTaskDetailId.value = createdTask.id
			setIsSaving(false)
			return
		}

		try {
			const createdTask = await saveTask(
				'/api/tasks',
				'POST',
				payload,
				milestoneList.find((m) => m.id === milestone)?.title ?? milestone,
			)
			upsertTask(createdTask)
			closeModal()
			activeTaskDetailId.value = createdTask.id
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
			testId='create-task-modal'
			ariaLabel={t('arial_create_task_dialog')}
		>
			<form onSubmit={handleSubmit} class='jk-dialog-form'>
				<div class='jk-modal-topbar'>
					<h2 class='jk-modal-topbar-title'>{t('task_create_new')}</h2>
					<button
						type='button'
						onClick={closeModal}
						class='jk-modal-win-btn jk-glass-cell'
						aria-label={t('arial_close_create_modal')}
					>
						<X class='jk-icon-md' aria-hidden='true' />
					</button>
				</div>

				<div class='jk-dialog-body jk-modal-grid-body'>
					{error && (
						<div class='jk-grid-alert' role='alert'>
							<span>{error}</span>
						</div>
					)}

					<div class='jk-grid-field'>
						<label for='task-create-title' class='jk-grid-field-label'>
							<span>
								{t('task_field_title')} <span class='jk-required'>*</span>
							</span>
						</label>
						<input
							id='task-create-title'
							type='text'
							value={title}
							onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
							placeholder={t('task_title_placeholder')}
							class='jk-grid-field-control'
							required
							aria-label={t('arial_new_task_title')}
							data-testid='task-create-title-input'
						/>
					</div>

					<div class='jk-grid-field'>
						<label for='task-create-summary' class='jk-grid-field-label'>
							<span>
								{t('task_field_summary')} <span class='jk-required'>*</span>
							</span>
						</label>
						<textarea
							id='task-create-summary'
							value={summary}
							onInput={(e) =>
								setSummary((e.target as HTMLTextAreaElement).value)
							}
							placeholder={t('task_summary_placeholder')}
							class='jk-grid-field-control'
							rows={2}
							required
							aria-label={t('arial_new_task_summary')}
							data-testid='task-create-summary-input'
						/>
					</div>

					<div class='jk-grid-form-4'>
						<div class='jk-grid-field'>
							<label for='task-create-status' class='jk-grid-field-label'>
								{t('task_field_column')}
							</label>
							<select
								id='task-create-status'
								value={status}
								onChange={(e) =>
									setStatus((e.target as HTMLSelectElement).value)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_select_initial_column')}
							>
								{cols.map((c) => (
									<option key={c.id} value={c.id}>
										{c.name}
									</option>
								))}
							</select>
						</div>

						<div class='jk-grid-field'>
							<label for='task-create-priority' class='jk-grid-field-label'>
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
								id='task-create-priority'
								value={priority}
								onChange={(e) =>
									setPriority((e.target as HTMLSelectElement).value as Priority)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_select_initial_priority')}
							>
								{priorityList.map((p) => (
									<option key={p.id} value={p.id}>
										{p.name}
									</option>
								))}
							</select>
						</div>

						<div class='jk-grid-field'>
							<label for='task-create-milestone' class='jk-grid-field-label'>
								{t('task_field_milestone')}
							</label>
							<select
								id='task-create-milestone'
								data-testid='task-create-milestone-select'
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
							<label for='task-create-target-at' class='jk-grid-field-label'>
								{t('task_field_target_at')}
							</label>
							<input
								id='task-create-target-at'
								type='datetime-local'
								value={targetAt}
								onInput={(e) =>
									setTargetAt((e.target as HTMLInputElement).value)
								}
								class='jk-grid-field-control'
								aria-label={t('arial_select_target_at')}
								data-testid='task-create-target-at-input'
							/>
						</div>
					</div>

					<div class='jk-grid-form-2'>
						<div class='jk-grid-field'>
							<label for='task-create-tags' class='jk-grid-field-label'>
								{t('task_field_tags')}
							</label>
							<input
								id='task-create-tags'
								type='text'
								value={tagsStr}
								onInput={(e) =>
									setTagsStr((e.target as HTMLInputElement).value)
								}
								placeholder='frontend, ui/ux, api'
								class='jk-grid-field-control'
								aria-label={t('arial_new_task_tags')}
							/>
						</div>

						<div class='jk-grid-field'>
							<label for='task-create-deps' class='jk-grid-field-label'>
								{t('task_field_dependencies')}
							</label>
							<input
								id='task-create-deps'
								type='text'
								value={depsStr}
								onInput={(e) =>
									setDepsStr((e.target as HTMLInputElement).value)
								}
								placeholder='260901-task-a, 260901-task-b'
								class='jk-grid-field-control jk-mono'
								aria-label={t('arial_new_task_dependencies')}
							/>
						</div>
					</div>

					<div class='jk-grid-field jk-grid-field-grow'>
						<label for='task-create-body' class='jk-grid-field-label'>
							{t('task_field_body')}
						</label>
						<textarea
							id='task-create-body'
							value={body}
							placeholder={t('task_create_body_placeholder')}
							onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)}
							class='jk-grid-field-control jk-mono'
							rows={6}
							aria-label={t('arial_new_task_body')}
						/>
					</div>
				</div>

				<div class='jk-task-detail-footer'>
					<button
						type='button'
						onClick={closeModal}
						disabled={isSaving}
						class='jk-modal-footer-btn jk-modal-footer-cancel jk-glass-cell'
						aria-label={t('arial_cancel_create')}
						data-testid='create-task-cancel-button'
					>
						{t('cancel')}
					</button>
					<button
						type='submit'
						disabled={isSaving}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						aria-label={t('arial_create_task')}
						data-testid='create-task-submit-button'
					>
						{isSaving ? t('task_creating') : t('task_create')}
					</button>
				</div>
			</form>
		</Modal>
	)
}
