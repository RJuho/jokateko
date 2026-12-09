import { config, connectionStatus, mode } from '../../state/store'
import { formatBrowserDateTime } from '../../utils/date'
import { t, uiLocale } from '../../utils/i18n'

interface ModeIndicatorProps {
	/** 'header' aligns right in the desktop navbar, 'menu' aligns left in the mobile menu. */
	variant: 'header' | 'menu'
}

/** Shows live connection state (Aurora Reeded Glass) or static/client build info (plain solid). */
export function ModeIndicator({ variant }: ModeIndicatorProps) {
	const build = config.value.build
	const currentMode = mode.value
	const isConnected = connectionStatus.value === 'connected'

	const branchInfo = build?.branch ? (
		<span>
			{build.branch}
			{build.commit && ` (${build.commit.slice(0, 7)})`}
		</span>
	) : null

	if (currentMode === 'live') {
		return (
			<div
				class='jk-mode jk-glass-surface'
				data-mode='live'
				data-variant={variant}
				data-glass-active='true'
				style={
					{
						'--glass-color': isConnected
							? 'var(--status-live)'
							: 'var(--status-reconnecting)',
					} as Record<string, string>
				}
				title={
					isConnected ? t('arial_live_connected') : t('arial_live_reconnecting')
				}
				data-testid='mode-indicator-live'
				data-connection={connectionStatus.value}
			>
				<div class='jk-mode-row'>
					<span class='jk-mode-label'>
						{isConnected ? 'live' : 'reconnecting'}
					</span>
				</div>
				{branchInfo && <div class='jk-mode-meta'>{branchInfo}</div>}
			</div>
		)
	}

	const isClient = currentMode === 'client'
	const formattedDate = formatBrowserDateTime(build?.time, uiLocale())
	return (
		<div
			class='jk-mode'
			data-mode={isClient ? 'client' : 'static'}
			data-variant={variant}
			data-testid={isClient ? 'mode-indicator-client' : 'mode-indicator-static'}
		>
			<div class='jk-mode-row'>
				{isClient ? 'Client' : formattedDate || 'Static'}
			</div>
			{branchInfo && <div class='jk-mode-meta'>{branchInfo}</div>}
		</div>
	)
}
