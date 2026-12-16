import { ChevronDown, User, X } from '@lucide/solid'
import { createEffect, createMemo, createSignal, Show } from 'solid-js'
import type { Column } from '../../schemas/models'
import {
	activeColumnDetailId,
	config,
	setActiveColumnDetailId,
} from '../../state/store'
import { t, tf, tParts } from '../../utils/i18n'
import { Modal } from '../common/Modal'

export function ColumnDetailModal() {
	const liveColumn = createMemo(() => {
		const id = activeColumnDetailId()
		return id ? config().board.columns.find((c) => c.id === id) : undefined
	})
	const [exitingColumn, setExitingColumn] = createSignal<Column | null>(null)

	createEffect(
		() => liveColumn(),
		(col) => {
			if (col) {
				setExitingColumn(col)
			}
		},
	)

	const displayColumn = createMemo(() => liveColumn() ?? exitingColumn())

	return (
		<Show when={displayColumn()}>
			{(col) => (
				<ColumnDetailDialog
					column={col()}
					open={Boolean(liveColumn())}
					onExited={() => {
						if (!activeColumnDetailId()) {
							setExitingColumn(null)
						}
					}}
				/>
			)}
		</Show>
	)
}

function ColumnDetailDialog(props: {
	column: Column
	open: boolean
	onExited: () => void
}) {
	const mcpInstructions = () => config().mcp?.instructions

	const isCreatable = createMemo(() => {
		const creatableStates = config().board.creatable_states ?? ['backlog']
		return (
			creatableStates.length === 0 || creatableStates.includes(props.column.id)
		)
	})
	const isDefaultCreate = createMemo(() => {
		const defaultCreateState = config().board.default_create_state || 'backlog'
		return props.column.id === defaultCreateState
	})
	const isEditable = createMemo(() => {
		const editableStates = config().board.editable_states ?? ['backlog']
		return (
			editableStates.length === 0 || editableStates.includes(props.column.id)
		)
	})

	function closeModal() {
		setActiveColumnDetailId(null)
	}

	return (
		<Modal
			open={props.open}
			onClose={closeModal}
			onExited={() => props.onExited()}
			size='sm'
			mobileSheet
			testId='column-detail-modal'
			ariaLabel={tf('arial_column_details', { name: props.column.name })}
		>
			<div class='jk-modal-topbar'>
				<div class='jk-task-detail-meta-strip no-scrollbar'>
					<span class='jk-modal-cell' data-testid='column-modal-badge'>
						<span
							class='jk-modal-status-dot'
							style={{ 'background-color': props.column.color }}
							aria-hidden='true'
						/>
						<span>{props.column.name}</span>
					</span>
					<span
						class='jk-modal-cell jk-mono jk-subtle'
						data-testid='column-modal-id'
					>
						{tf('column_status_id', { id: props.column.id })}
					</span>
				</div>
				<button
					type='button'
					class='jk-modal-win-btn jk-glass-cell'
					onClick={closeModal}
					aria-label={t('arial_close_modal')}
					data-testid='column-modal-close-btn'
				>
					<X class='jk-icon-md' aria-hidden='true' />
				</button>
			</div>

			<div class='jk-dialog-body jk-modal-grid-body'>
				<div class='jk-task-detail-bar'>
					<h4 class='jk-section-label jk-task-detail-bar-label'>
						{t('column_handled_by')}
					</h4>
				</div>
				<Show
					when={props.column.handled_by}
					fallback={
						<div
							class='jk-modal-band jk-modal-handler-band'
							data-testid='column-modal-handled-by'
						>
							<div class='jk-modal-handler-row'>
								<span
									class='jk-badge jk-mono'
									data-size='xs'
									data-variant='ghost'
								>
									{t('column_unassigned')}
								</span>
								<span class='jk-muted'>{t('column_unassigned_text')}</span>
							</div>
						</div>
					}
				>
					{(handledBy) => (
						<div
							class='jk-modal-band jk-modal-handler-band'
							data-testid='column-modal-handled-by'
						>
							<div class='jk-modal-handler-row'>
								<User
									class='jk-icon-md jk-muted jk-shrink-0'
									aria-hidden='true'
								/>
								<strong>{handledBy()}</strong>
								<span
									class='jk-badge jk-mono'
									data-size='xs'
									data-variant='outline'
								>
									{t('column_assigned')}
								</span>
							</div>
							<p class='jk-muted'>
								{tParts('column_assigned_text', {
									handler: <strong>{handledBy()}</strong>,
								})}
							</p>
						</div>
					)}
				</Show>

				<div class='jk-task-detail-bar'>
					<h4 class='jk-section-label jk-task-detail-bar-label'>
						{t('column_instructions')}
					</h4>
				</div>
				<Show
					when={props.column.instructions}
					fallback={
						<div
							class='jk-modal-band jk-subtle'
							style={{ 'font-style': 'italic' }}
							data-testid='column-modal-instructions'
						>
							{tParts('column_no_instructions', {
								instructions: (
									<code class='jk-code-inline'>instructions = "..."</code>
								),
								section: <code class='jk-code-inline'>[[board.columns]]</code>,
							})}
						</div>
					}
				>
					{(instructions) => (
						<div
							class='jk-modal-band'
							style={{ 'white-space': 'pre-wrap' }}
							data-testid='column-modal-instructions'
						>
							{instructions()}
						</div>
					)}
				</Show>

				<div class='jk-task-detail-bar'>
					<h4 class='jk-section-label jk-task-detail-bar-label'>
						{t('column_policies')}
					</h4>
				</div>
				<div class='jk-grid-form-2'>
					<div class='jk-grid-policy-cell'>
						<span class='jk-section-label'>{t('column_task_creation')}</span>
						<div class='jk-modal-policy-status'>
							<span
								class='jk-dot'
								data-status={isCreatable() ? 'success' : undefined}
								aria-hidden='true'
							/>
							<span class='jk-mono jk-uppercase'>
								{isCreatable()
									? t('column_creation_allowed')
									: t('column_creation_restricted')}
							</span>
							<Show when={isDefaultCreate()}>
								<span
									class='jk-badge jk-mono'
									data-size='xs'
									data-variant='outline'
								>
									{t('column_creation_default')}
								</span>
							</Show>
						</div>
						<p class='jk-field-hint'>
							{isCreatable()
								? isDefaultCreate()
									? t('column_creation_default_text')
									: t('column_creation_allowed_text')
								: t('column_creation_restricted_text')}
						</p>
					</div>

					<div class='jk-grid-policy-cell'>
						<span class='jk-section-label'>{t('column_spec_editing')}</span>
						<div class='jk-modal-policy-status'>
							<span
								class='jk-dot'
								data-status={isEditable() ? 'info' : 'warning'}
								aria-hidden='true'
							/>
							<span class='jk-mono jk-uppercase'>
								{isEditable() ? t('column_editable') : t('column_locked')}
							</span>
						</div>
						<p class='jk-field-hint'>
							{isEditable()
								? t('column_editable_text')
								: t('column_locked_text')}
						</p>
					</div>
				</div>

				<Show when={mcpInstructions()}>
					{(instructions) => (
						<details class='jk-modal-details'>
							<summary class='jk-modal-details-summary jk-glass-cell jk-section-label'>
								<span>{t('column_mcp_prompt')}</span>
								<ChevronDown
									class='jk-icon-xs jk-modal-details-chevron'
									aria-hidden='true'
								/>
							</summary>
							<div class='jk-modal-details-content'>{instructions()}</div>
						</details>
					)}
				</Show>
			</div>

			<div class='jk-task-detail-footer' data-justify='end'>
				<button
					type='button'
					class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
					onClick={closeModal}
					data-testid='column-modal-close'
				>
					{t('close')}
				</button>
			</div>
		</Modal>
	)
}
