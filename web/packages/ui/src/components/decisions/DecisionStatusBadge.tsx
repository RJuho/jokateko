import type { DecisionStatus } from '../../schemas/models'
import { type TranslationKey, t } from '../../utils/i18n'

const STATUS_LABEL_KEY: Record<DecisionStatus, TranslationKey> = {
	pending: 'decision_status_pending',
	answered: 'decision_status_answered',
	resolved: 'decision_status_resolved',
	dismissed: 'decision_status_dismissed',
}

const STATUS_VARIANT: Record<
	DecisionStatus,
	'warning' | 'primary' | 'success' | 'ghost'
> = {
	pending: 'warning',
	answered: 'primary',
	resolved: 'success',
	dismissed: 'ghost',
}

export function decisionStatusLabel(status: DecisionStatus): string {
	return t(STATUS_LABEL_KEY[status])
}

export function DecisionStatusBadge(props: {
	status: DecisionStatus
	size?: 'xs' | 'sm'
	testId?: string
}) {
	return (
		<span
			class='jk-badge jk-decision-status-badge'
			data-variant={STATUS_VARIANT[props.status]}
			data-size={props.size ?? 'xs'}
			data-status={props.status}
			data-testid={props.testId}
		>
			{decisionStatusLabel(props.status)}
		</span>
	)
}
