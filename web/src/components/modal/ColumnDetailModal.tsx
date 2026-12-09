import { ChevronDown, User, X } from 'lucide-preact'
import { useEffect, useState } from 'preact/hooks'
import type { Column } from '../../schemas/models'
import { activeColumnDetailId, config } from '../../state/store'
import { t, tf, tParts } from '../../utils/i18n'
import { Modal } from '../common/Modal'

export function ColumnDetailModal() {
	const columnId = activeColumnDetailId.value
	const liveColumn = columnId
		? config.value.board.columns.find((c) => c.id === columnId)
		: undefined
	const [exitingColumn, setExitingColumn] = useState<Column | null>(null)

	useEffect(() => {
		if (liveColumn) {
			setExitingColumn(liveColumn)
		}
	}, [liveColumn])

	const displayColumn = liveColumn ?? exitingColumn
	if (!displayColumn) {
		return null
	}

	return (
		<ColumnDetailDialog
			column={displayColumn}
			open={Boolean(liveColumn)}
			onExited={() => {
				if (!activeColumnDetailId.value) {
					setExitingColumn(null)
				}
			}}
		/>
	)
}

function ColumnDetailDialog({
	column,
	open,
	onExited,
}: {
	column: Column
	open: boolean
	onExited: () => void
}) {
	const boardCfg = config.value.board
	const mcpInstructions = config.value.mcp?.instructions

	function closeModal() {
		activeColumnDetailId.value = null
	}

	const creatableStates = boardCfg.creatable_states ?? ['backlog']
	const isCreatable =
		creatableStates.length === 0 || creatableStates.includes(column.id)
	const defaultCreateState = boardCfg.default_create_state || 'backlog'
	const isDefaultCreate = column.id === defaultCreateState

	const editableStates = boardCfg.editable_states ?? ['backlog']
	const isEditable =
		editableStates.length === 0 || editableStates.includes(column.id)

	return (
		<Modal
			open={open}
			onClose={closeModal}
			onExited={onExited}
			size='sm'
			mobileSheet
			testId='column-detail-modal'
			ariaLabel={tf('arial_column_details', { name: column.name })}
		>
			<div class='jk-modal-topbar'>
				<div class='jk-task-detail-meta-strip no-scrollbar'>
					<span class='jk-modal-cell' data-testid='column-modal-badge'>
						<span
							class='jk-modal-status-dot'
							style={{ backgroundColor: column.color }}
							aria-hidden='true'
						/>
						<span>{column.name}</span>
					</span>
					<span
						class='jk-modal-cell jk-mono jk-subtle'
						data-testid='column-modal-id'
					>
						{tf('column_status_id', { id: column.id })}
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
				{column.handled_by ? (
					<div
						class='jk-modal-band jk-modal-handler-band'
						data-testid='column-modal-handled-by'
					>
						<div class='jk-modal-handler-row'>
							<User
								class='jk-icon-md jk-muted jk-shrink-0'
								aria-hidden='true'
							/>
							<strong>{column.handled_by}</strong>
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
								handler: <strong>{column.handled_by}</strong>,
							})}
						</p>
					</div>
				) : (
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
				)}

				<div class='jk-task-detail-bar'>
					<h4 class='jk-section-label jk-task-detail-bar-label'>
						{t('column_instructions')}
					</h4>
				</div>
				{column.instructions ? (
					<div
						class='jk-modal-band'
						style={{ whiteSpace: 'pre-wrap' }}
						data-testid='column-modal-instructions'
					>
						{column.instructions}
					</div>
				) : (
					<div
						class='jk-modal-band jk-subtle'
						style={{ fontStyle: 'italic' }}
						data-testid='column-modal-instructions'
					>
						{tParts('column_no_instructions', {
							instructions: (
								<code class='jk-code-inline'>instructions = "..."</code>
							),
							section: <code class='jk-code-inline'>[[board.columns]]</code>,
						})}
					</div>
				)}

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
								data-status={isCreatable ? 'success' : undefined}
								aria-hidden='true'
							/>
							<span class='jk-mono jk-uppercase'>
								{isCreatable
									? t('column_creation_allowed')
									: t('column_creation_restricted')}
							</span>
							{isDefaultCreate && (
								<span
									class='jk-badge jk-mono'
									data-size='xs'
									data-variant='outline'
								>
									{t('column_creation_default')}
								</span>
							)}
						</div>
						<p class='jk-field-hint'>
							{isCreatable
								? isDefaultCreate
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
								data-status={isEditable ? 'info' : 'warning'}
								aria-hidden='true'
							/>
							<span class='jk-mono jk-uppercase'>
								{isEditable ? t('column_editable') : t('column_locked')}
							</span>
						</div>
						<p class='jk-field-hint'>
							{isEditable ? t('column_editable_text') : t('column_locked_text')}
						</p>
					</div>
				</div>

				{mcpInstructions && (
					<details class='jk-modal-details'>
						<summary class='jk-modal-details-summary jk-glass-cell jk-section-label'>
							<span>{t('column_mcp_prompt')}</span>
							<ChevronDown
								class='jk-icon-xs jk-modal-details-chevron'
								aria-hidden='true'
							/>
						</summary>
						<div class='jk-modal-details-content'>{mcpInstructions}</div>
					</details>
				)}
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
