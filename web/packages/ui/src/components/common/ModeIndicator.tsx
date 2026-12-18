import { Show } from 'solid-js'
import { config, connectionStatus, mode } from '../../state/store'
import { getTransport } from '../../transport'
import { formatBrowserDateTime } from '../../utils/date'
import { t, uiLocale } from '../../utils/i18n'

interface ModeIndicatorProps {
	/** 'header' aligns right in the desktop navbar, 'menu' aligns left in the mobile menu. */
	variant: 'header' | 'menu'
}

/** Shows live connection state (Aurora Reeded Glass) or static/client build info (plain solid). */
export function ModeIndicator(props: ModeIndicatorProps) {
	const isConnected = () => connectionStatus() === 'connected'
	const isClient = () => mode() === 'client'
	const transportMode = () => getTransport().mode
	const isP2P = () => transportMode() === 'p2p'
	const build = () => config().build

	return (
		<Show
			when={mode() === 'live'}
			fallback={
				<div
					class='jk-mode'
					data-mode={isClient() ? 'client' : 'static'}
					data-variant={props.variant}
					data-testid={
						isClient() ? 'mode-indicator-client' : 'mode-indicator-static'
					}
				>
					<div class='jk-mode-row'>
						{isClient()
							? 'Client'
							: formatBrowserDateTime(build()?.time, uiLocale()) || 'Static'}
					</div>
					<Show when={build()?.branch}>
						{(branch) => (
							<div class='jk-mode-meta'>
								<span>
									{branch()}
									{build()?.commit && ` (${build()?.commit?.slice(0, 7)})`}
								</span>
							</div>
						)}
					</Show>
				</div>
			}
		>
			<div
				class='jk-mode jk-glass-surface'
				data-mode='live'
				data-variant={props.variant}
				data-glass-active='true'
				style={{
					'--glass-color': isConnected()
						? 'var(--status-live)'
						: 'var(--status-reconnecting)',
				}}
				title={
					isConnected()
						? t('arial_live_connected')
						: t('arial_live_reconnecting')
				}
				data-testid='mode-indicator-live'
				data-transport={transportMode()}
				data-connection={connectionStatus()}
			>
				<div class='jk-mode-row'>
					<span class='jk-mode-label'>
						{isConnected() ? (isP2P() ? 'p2p' : 'live') : 'reconnecting'}
					</span>
				</div>
				<Show when={build()?.branch}>
					{(branch) => (
						<div class='jk-mode-meta'>
							<span>
								{branch()}
								{build()?.commit && ` (${build()?.commit?.slice(0, 7)})`}
							</span>
						</div>
					)}
				</Show>
			</div>
		</Show>
	)
}
