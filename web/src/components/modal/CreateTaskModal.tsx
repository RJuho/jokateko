import { X } from '@lucide/solid'
import { createEffect, createSignal, Show } from 'solid-js'
import type { Priority, Task } from '../../schemas/models'
import {
	config,
	configuredPriorities,
	createTaskInitialColumnId,
	createTaskInitialTargetDate,
	isCreateTaskModalOpen,
	milestones,
	mode,
	setActiveTaskDetailId,
	setCreateTaskInitialColumnId,
	setCreateTaskInitialTargetDate,
	setIsCreateTaskModalOpen,
	upsertTask,
} from '../../state/store'
import { countCriteria } from '../../utils/criteria'
import { t } from '../../utils/i18n'
import { saveTask } from '../../utils/taskApi'
import { Modal } from '../common/Modal'
import { TaskFormFields } from './TaskFormFields'

export function CreateTaskModal() {
	const [mounted, setMounted] = createSignal(false)

	createEffect(
		() => isCreateTaskModalOpen(),
		(isOpen) => {
			if (isOpen) {
				setMounted(true)
			}
		},
	)

	return (
		<Show when={isCreateTaskModalOpen() || mounted()}>
			<CreateTaskDialog
				open={isCreateTaskModalOpen()}
				onExited={() => {
					if (!isCreateTaskModalOpen()) {
						setMounted(false)
					}
				}}
			/>
		</Show>
	)
}

function CreateTaskDialog(props: { open: boolean; onExited: () => void }) {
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

	let wasOpen = false

	// Reset form whenever a new open session begins
	createEffect(
		() =>
			[
				props.open,
				createTaskInitialColumnId(),
				createTaskInitialTargetDate(),
				config().board.default_create_state,
				config().board.columns[0]?.id,
			] as const,
		([open, initialCol, initialTarget, defaultCreate, firstCol]) => {
			if (!open) {
				wasOpen = false
				return
			}
			if (wasOpen) return
			wasOpen = true

			setTitle('')
			setSummary('')
			setStatus(initialCol || defaultCreate || firstCol || 'backlog')
			setPriority('medium')
			setMilestone('')
			setTargetAt(initialTarget || '')
			setTagsStr('')
			setDepsStr('')
			setBody('')
			setIsSaving(false)
			setError(null)
		},
	)

	function closeModal() {
		setCreateTaskInitialColumnId(null)
		setCreateTaskInitialTargetDate(null)
		setIsCreateTaskModalOpen(false)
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
			milestone:
				currentMilestone.trim() === '' ? undefined : currentMilestone.trim(),
			target_at:
				currentTargetAt.trim() === '' ? undefined : currentTargetAt.trim(),
			tags: parsedTags,
			dependencies: parsedDeps,
			body: currentBody,
		}

		if (mode() !== 'live') {
			const now = new Date().toISOString()
			const createdTask: Task = {
				id: `task-${Date.now().toString(36)}`,
				title: currentTitle.trim(),
				summary: currentSummary.trim(),
				status: currentStatus,
				priority: currentPriority,
				milestone:
					currentMilestone.trim() === '' ? undefined : currentMilestone.trim(),
				target_at:
					currentTargetAt.trim() === '' ? undefined : currentTargetAt.trim(),
				tags: parsedTags,
				dependencies: parsedDeps,
				body: currentBody,
				...countCriteria(currentBody),
				created_at: now,
				changed_at: now,
			}
			upsertTask(createdTask)
			closeModal()
			setActiveTaskDetailId(createdTask.id)
			setIsSaving(false)
			return
		}

		try {
			const milestoneTitle =
				milestones().find((m) => m.id === currentMilestone)?.title
				?? currentMilestone
			const createdTask = await saveTask(
				'/api/tasks',
				'POST',
				payload,
				milestoneTitle,
			)
			upsertTask(createdTask)
			closeModal()
			setActiveTaskDetailId(createdTask.id)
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

				<TaskFormFields
					mode='create'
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
						aria-label={t('arial_cancel_create')}
						data-testid='create-task-cancel-button'
					>
						{t('cancel')}
					</button>
					<button
						type='submit'
						disabled={isSaving()}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						aria-label={t('arial_create_task')}
						data-testid='create-task-submit-button'
					>
						{isSaving() ? t('task_creating') : t('task_create')}
					</button>
				</div>
			</form>
		</Modal>
	)
}
