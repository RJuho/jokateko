import { createMemo, For, Show } from 'solid-js'
import type {
	Column,
	Milestone,
	Priority,
	PriorityConfig,
} from '../../schemas/models'
import { t, tf } from '../../utils/i18n'

export interface TaskFormFieldsProps {
	mode: 'create' | 'edit'
	error: string | null
	title: string
	onTitleInput: (value: string) => void
	summary: string
	onSummaryInput: (value: string) => void
	status: string
	onStatusChange: (value: string) => void
	priority: Priority
	onPriorityChange: (value: Priority) => void
	milestone: string
	onMilestoneChange: (value: string) => void
	targetAt: string
	onTargetAtInput: (value: string) => void
	tagsStr: string
	onTagsInput: (value: string) => void
	depsStr: string
	onDepsInput: (value: string) => void
	body: string
	onBodyInput: (value: string) => void
	isBodyEditable?: boolean
	lockedStatus?: string
	columns: Column[]
	priorities: PriorityConfig[]
	milestones: Milestone[]
}

/**
 * Shared Swiss-grid task form fields used by both CreateTaskModal and
 * TaskEditModal, preserving exact field IDs, labels, and test IDs per mode.
 */
export function TaskFormFields(props: TaskFormFieldsProps) {
	const isCreate = () => props.mode === 'create'
	const idPrefix = () => (isCreate() ? 'task-create' : 'task-edit')
	const isBodyEditable = () => props.isBodyEditable ?? true

	const priorityColor = createMemo(
		() => props.priorities.find((p) => p.id === props.priority)?.color,
	)

	return (
		<div class='jk-dialog-body jk-modal-grid-body'>
			<Show when={props.error}>
				{(err) => (
					<div class='jk-grid-alert' role='alert'>
						<span>{err()}</span>
					</div>
				)}
			</Show>

			<div class='jk-grid-field'>
				<label for={`${idPrefix()}-title`} class='jk-grid-field-label'>
					<span>
						{t('task_field_title')} <span class='jk-required'>*</span>
					</span>
				</label>
				<input
					id={`${idPrefix()}-title`}
					type='text'
					value={props.title}
					onInput={(e) => props.onTitleInput(e.currentTarget.value)}
					placeholder={isCreate() ? t('task_title_placeholder') : undefined}
					class='jk-grid-field-control'
					required
					aria-label={
						isCreate() ? t('arial_new_task_title') : t('arial_task_title')
					}
					data-testid={`${idPrefix()}-title-input`}
				/>
			</div>

			<div class='jk-grid-field'>
				<label for={`${idPrefix()}-summary`} class='jk-grid-field-label'>
					<span>
						{t('task_field_summary')} <span class='jk-required'>*</span>
					</span>
				</label>
				<textarea
					id={`${idPrefix()}-summary`}
					value={props.summary}
					onInput={(e) => props.onSummaryInput(e.currentTarget.value)}
					placeholder={isCreate() ? t('task_summary_placeholder') : undefined}
					class='jk-grid-field-control'
					rows={2}
					required
					aria-label={
						isCreate() ? t('arial_new_task_summary') : t('arial_task_summary')
					}
					data-testid={`${idPrefix()}-summary-input`}
				/>
			</div>

			<div class='jk-grid-form-4'>
				<div class='jk-grid-field'>
					<label for={`${idPrefix()}-status`} class='jk-grid-field-label'>
						{t('task_field_column')}
					</label>
					<select
						id={`${idPrefix()}-status`}
						value={props.status}
						onChange={(e) => props.onStatusChange(e.currentTarget.value)}
						class='jk-grid-field-control'
						aria-label={
							isCreate()
								? t('arial_select_initial_column')
								: t('arial_select_column')
						}
					>
						<For each={props.columns} keyed={(c) => c.id}>
							{(c) => (
								<option value={c().id} selected={props.status === c().id}>
									{c().name}
								</option>
							)}
						</For>
					</select>
				</div>

				<div class='jk-grid-field'>
					<label for={`${idPrefix()}-priority`} class='jk-grid-field-label'>
						<span>{t('task_field_priority')}</span>
						<Show when={priorityColor()}>
							{(color) => (
								<span
									class='jk-priority-swatch'
									style={{ 'background-color': color() }}
									aria-hidden='true'
								/>
							)}
						</Show>
					</label>
					<select
						id={`${idPrefix()}-priority`}
						value={props.priority}
						onChange={(e) =>
							props.onPriorityChange(e.currentTarget.value as Priority)
						}
						class='jk-grid-field-control'
						aria-label={
							isCreate()
								? t('arial_select_initial_priority')
								: t('arial_select_priority')
						}
					>
						<For each={props.priorities} keyed={(p) => p.id}>
							{(p) => (
								<option value={p().id} selected={props.priority === p().id}>
									{p().name}
								</option>
							)}
						</For>
					</select>
				</div>

				<div class='jk-grid-field'>
					<label for={`${idPrefix()}-milestone`} class='jk-grid-field-label'>
						{t('task_field_milestone')}
					</label>
					<select
						id={`${idPrefix()}-milestone`}
						data-testid={`${idPrefix()}-milestone-select`}
						value={props.milestone}
						onChange={(e) => props.onMilestoneChange(e.currentTarget.value)}
						class='jk-grid-field-control'
						aria-label={t('arial_select_milestone')}
					>
						<option value='' selected={props.milestone === ''}>
							{t('none')}
						</option>
						<For each={props.milestones} keyed={(m) => m.id}>
							{(m) => (
								<option value={m().id} selected={props.milestone === m().id}>
									{m().title}
								</option>
							)}
						</For>
					</select>
				</div>

				<div class='jk-grid-field'>
					<label for={`${idPrefix()}-target-at`} class='jk-grid-field-label'>
						{t('task_field_target_at')}
					</label>
					<input
						id={`${idPrefix()}-target-at`}
						type='datetime-local'
						value={props.targetAt}
						onInput={(e) => props.onTargetAtInput(e.currentTarget.value)}
						class='jk-grid-field-control'
						aria-label={
							isCreate() ? t('arial_select_target_at') : t('arial_target_at')
						}
						data-testid={`${idPrefix()}-target-at-input`}
					/>
				</div>
			</div>

			<div class='jk-grid-form-2'>
				<div class='jk-grid-field'>
					<label for={`${idPrefix()}-tags`} class='jk-grid-field-label'>
						{t('task_field_tags')}
					</label>
					<input
						id={`${idPrefix()}-tags`}
						type='text'
						value={props.tagsStr}
						onInput={(e) => props.onTagsInput(e.currentTarget.value)}
						placeholder='frontend, ui/ux, api'
						class='jk-grid-field-control'
						aria-label={
							isCreate() ? t('arial_new_task_tags') : t('arial_task_tags')
						}
					/>
				</div>

				<div class='jk-grid-field'>
					<label for={`${idPrefix()}-deps`} class='jk-grid-field-label'>
						{t('task_field_dependencies')}
					</label>
					<input
						id={`${idPrefix()}-deps`}
						type='text'
						value={props.depsStr}
						onInput={(e) => props.onDepsInput(e.currentTarget.value)}
						placeholder='260901-task-a, 260901-task-b'
						class='jk-grid-field-control jk-mono'
						aria-label={
							isCreate()
								? t('arial_new_task_dependencies')
								: t('arial_task_dependencies')
						}
					/>
				</div>
			</div>

			<div class='jk-grid-field jk-grid-field-grow'>
				<Show
					when={!isCreate()}
					fallback={
						<label for={`${idPrefix()}-body`} class='jk-grid-field-label'>
							{t('task_field_body')}
						</label>
					}
				>
					<div class='jk-grid-field-label'>
						<label for={`${idPrefix()}-body`}>{t('task_field_body')}</label>
						<Show when={!isBodyEditable()}>
							<span class='jk-warning-text'>
								{tf('task_body_locked', { status: props.lockedStatus ?? '' })}
							</span>
						</Show>
					</div>
				</Show>
				<textarea
					id={`${idPrefix()}-body`}
					value={props.body}
					disabled={!isBodyEditable()}
					onInput={(e) => props.onBodyInput(e.currentTarget.value)}
					placeholder={
						isCreate()
							? t('task_create_body_placeholder')
							: t('task_edit_body_placeholder')
					}
					class='jk-grid-field-control jk-mono'
					rows={6}
					aria-label={
						isCreate() ? t('arial_new_task_body') : t('arial_task_body')
					}
				/>
			</div>
		</div>
	)
}
