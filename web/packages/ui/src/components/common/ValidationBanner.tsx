import { TriangleAlert, X } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { setValidationWarnings, validationWarnings } from '../../state/store'
import { t } from '../../utils/i18n'

export function ValidationBanner() {
	const [isExpanded, setIsExpanded] = createSignal(false)

	return (
		<Show when={validationWarnings().length > 0}>
			<div
				class='jk-validation-banner'
				role='alert'
				aria-live='polite'
				data-testid='validation-error-banner'
			>
				<div class='jk-flex jk-gap-2 jk-grow'>
					<TriangleAlert
						class='jk-icon-lg jk-shrink-0'
						style={{ color: 'var(--status-warning)' }}
						aria-hidden='true'
					/>
					<div class='jk-grow'>
						<strong>Schema Warning: </strong>
						<span>
							Found {validationWarnings().length} issue
							{validationWarnings().length > 1 ? 's' : ''} in snapshot data.
							Rendering available fields.
						</span>

						<Show when={isExpanded()}>
							<ul class='jk-validation-list'>
								<For each={validationWarnings()} keyed={false}>
									{(warning) => <li>{warning()}</li>}
								</For>
							</ul>
						</Show>
					</div>
				</div>

				<div class='jk-flex jk-items-center jk-gap-1 jk-shrink-0'>
					<button
						type='button'
						onClick={() => setIsExpanded((prev) => !prev)}
						class='jk-btn'
						data-variant='ghost'
						data-size='xs'
						aria-expanded={isExpanded() ? 'true' : 'false'}
						aria-label={
							isExpanded()
								? t('arial_hide_issue_details')
								: t('arial_show_issue_details')
						}
					>
						{isExpanded() ? 'Hide Details' : 'View Details'}
					</button>
					<button
						type='button'
						onClick={() => setValidationWarnings([])}
						class='jk-btn'
						data-variant='ghost'
						data-size='xs'
						data-shape='square'
						aria-label={t('arial_dismiss_schema_warning')}
					>
						<X class='jk-icon-sm' aria-hidden='true' />
					</button>
				</div>
			</div>
		</Show>
	)
}
