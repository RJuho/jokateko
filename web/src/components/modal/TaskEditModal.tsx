import { X } from '@lucide/solid'
import { createEffect, createMemo, createSignal, Show } from 'solid-js'
import type { Priority, Task } from '../../schemas/models'
import {
	activeTaskEditId,
	config,
	configuredPriorities,
	milestones,
	mode,
	setActiveTaskDetailId,
	setActiveTaskEditId,
	tasks,
	upsertTask,
} from '../../state/store'
import { countCriteria } from '../../utils/criteria'
import { t, tf } from '../../utils/i18n'
import { saveTask } from '../../utils/taskApi'
import { Modal } from '../common/Modal'
import { TaskFormFields } from './TaskFormFields'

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
	const liveTask = createMemo(() => {
		const id = activeTaskEditId()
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
				<TaskEditDialog
					task={task()}
					open={Boolean(liveTask())}
					onExited={() => {
						if (!activeTaskEditId()) {
							setExitingTask(null)
						}
					}}
				/>
			)}
		</Show>
	)
}

function TaskEditDialog(props: {
	task: Task
	open: boolean
	onExited: () => void
}) {
	const isBodyEditable = createMemo(() => {
		const editableStates = config().board?.editable_states || ['backlog']
		return editableStates.includes(props.task.status)
	})

	const [title, setTitle] = createSignal('')
	const [summary, setSummary] = createSignal('')
	const [status, setStatus] = createSignal('backlog')
	const [priority, setPriority] = createSignal<Priority>('medium')
	const [milestone, setMilestone] = createSignal('')
	const [targetAt, setTargetAt] = createSignal('')
	const [tagsStr, setTagsStr] = createSignal('')
	const [depsStr, setDepsStr] = createSignal('')
	const [body, setBody] = createSignal('')
	const [isSaving, setIsSaving] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)

	// Re-initialize form for every new open session or switched task
	let lastSessionKey: string | null = null
	createEffect(
		() => (props.open ? props.task : null),
		(task) => {
			const nextKey = task ? task.id : null
			if (!task || nextKey === lastSessionKey) {
				lastSessionKey = nextKey
				return
			}
			lastSessionKey = nextKey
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
		},
	)

	function closeModal() {
		setActiveTaskEditId(null)
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault()
		const currentTitle = title()
		const currentSummary = summary()
		if (!currentTitle.trim()) {
			setError(t('task_title_required'))
			return
		}
		if (!currentSummary.trim()) {
			setError(t('task_summary_required'))
			return
		}

		setIsSaving(true)
		setError(null)

		const task = props.task
		const parsedTags = tagsStr()
			.split(',')
			.map((tag) => tag.trim())
			.filter(Boolean)

		const parsedDeps = depsStr()
			.split(',')
			.map((d) => d.trim())
			.filter(Boolean)

		const currentStatus = status()
		const currentPriority = priority()
		const currentMilestone = milestone()
		const currentTargetAt = targetAt()
		const currentBody = body()

		const payload = {
			title: currentTitle.trim(),
			summary: currentSummary.trim(),
			status: currentStatus,
			priority: currentPriority,
			// '' clears the milestone; null would leave it unchanged on the server
			milestone: currentMilestone.trim(),
			target_at: currentTargetAt.trim() === '' ? '' : currentTargetAt.trim(),
			tags: parsedTags,
			dependencies: parsedDeps,
			body: isBodyEditable() ? currentBody : task.body,
		}

		if (mode() !== 'live') {
			const updatedTask: Task = {
				...task,
				title: currentTitle.trim(),
				summary: currentSummary.trim(),
				status: currentStatus,
				priority: currentPriority,
				milestone:
					currentMilestone.trim() === '' ? null : currentMilestone.trim(),
				target_at: currentTargetAt.trim() === '' ? '' : currentTargetAt.trim(),
				changed_at: new Date().toISOString(),
				tags: parsedTags,
				dependencies: parsedDeps,
				body: currentBody,
				// Server-rendered HTML is stale after a local edit
				body_html: currentBody === task.body ? task.body_html : undefined,
				...countCriteria(currentBody),
			}
			upsertTask(updatedTask)
			closeModal()
			setActiveTaskDetailId(updatedTask.id)
			setIsSaving(false)
			return
		}

		try {
			const milestoneTitle =
				milestones().find((m) => m.id === currentMilestone)?.title
				?? currentMilestone
			const updatedTask = await saveTask(
				`/api/tasks/${encodeURIComponent(task.id)}`,
				'PUT',
				payload,
				milestoneTitle,
			)
			upsertTask(updatedTask)
			closeModal()
			setActiveTaskDetailId(updatedTask.id)
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err))
		} finally {
			setIsSaving(false)
		}
	}

	return (
		<Modal
			open={props.open}
			onClose={closeModal}
			onExited={() => props.onExited()}
			size='md'
			mobileSheet
			testId='task-edit-modal'
			ariaLabel={tf('arial_edit_task_dialog', { title: props.task.title })}
		>
			<form onSubmit={handleSubmit} class='jk-dialog-form'>
				<div class='jk-modal-topbar'>
					<h2 class='jk-modal-topbar-title'>{t('task_edit')}</h2>
					<div class='jk-task-detail-controls'>
						<span class='jk-modal-cell jk-mono jk-subtle jk-modal-edit-id'>
							{props.task.id}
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

				<TaskFormFields
					mode='edit'
					error={error()}
					title={title()}
					onTitleInput={setTitle}
					summary={summary()}
					onSummaryInput={setSummary}
					status={status()}
					onStatusChange={setStatus}
					priority={priority()}
					onPriorityChange={setPriority}
					milestone={milestone()}
					onMilestoneChange={setMilestone}
					targetAt={targetAt()}
					onTargetAtInput={setTargetAt}
					tagsStr={tagsStr()}
					onTagsInput={setTagsStr}
					depsStr={depsStr()}
					onDepsInput={setDepsStr}
					body={body()}
					onBodyInput={setBody}
					isBodyEditable={isBodyEditable()}
					lockedStatus={props.task.status}
					columns={config().board.columns}
					priorities={configuredPriorities()}
					milestones={milestones()}
				/>

				<div class='jk-task-detail-footer'>
					<button
						type='button'
						onClick={closeModal}
						disabled={isSaving()}
						class='jk-modal-footer-btn jk-modal-footer-cancel jk-glass-cell'
						aria-label={t('arial_cancel_editing')}
					>
						{t('cancel')}
					</button>
					<button
						type='submit'
						disabled={isSaving()}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						aria-label={t('arial_save_changes')}
						data-testid='save-task-button'
					>
						{isSaving() ? t('saving') : t('task_save_changes')}
					</button>
				</div>
			</form>
		</Modal>
	)
}
