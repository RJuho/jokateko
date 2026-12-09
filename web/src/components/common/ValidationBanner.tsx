import { TriangleAlert, X } from 'lucide-preact'
import { useState } from 'preact/hooks'
import { validationWarnings } from '../../state/store'
import { t } from '../../utils/i18n'

export function ValidationBanner() {
	const warnings = validationWarnings.value
	const [isExpanded, setIsExpanded] = useState(false)

	if (warnings.length === 0) {
		return null
	}

	return (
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
						Found {warnings.length} issue{warnings.length > 1 ? 's' : ''} in
						snapshot data. Rendering available fields.
					</span>

					{isExpanded && (
						<ul class='jk-validation-list'>
							{warnings.map((w, idx) => (
								<li key={idx}>{w}</li>
							))}
						</ul>
					)}
				</div>
			</div>

			<div class='jk-flex jk-items-center jk-gap-1 jk-shrink-0'>
				<button
					type='button'
					onClick={() => setIsExpanded(!isExpanded)}
					class='jk-btn'
					data-variant='ghost'
					data-size='xs'
					aria-expanded={isExpanded}
					aria-label={
						isExpanded
							? t('arial_hide_issue_details')
							: t('arial_show_issue_details')
					}
				>
					{isExpanded ? 'Hide Details' : 'View Details'}
				</button>
				<button
					type='button'
					onClick={() => {
						validationWarnings.value = []
					}}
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
	)
}
