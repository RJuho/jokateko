import { RefreshCw } from '@lucide/solid'
import { Show } from 'solid-js'

export interface UpdateTopBarProps {
	visible: boolean
	onReload: () => void
}

/**
 * Whole-page-width Swiss Grid update bar rendered above `<Header />` whenever
 * a new Service Worker is waiting to activate (`registerType: 'prompt'`).
 */
export function UpdateTopBar(props: UpdateTopBarProps) {
	return (
		<Show when={props.visible}>
			<div
				class='jk-pwa-update-bar'
				role='status'
				aria-live='polite'
				data-testid='pwa-update-banner'
			>
				<button
					type='button'
					onClick={() => props.onReload()}
					class='jk-pwa-update-btn jk-glass-cell'
					data-testid='pwa-update-reload'
				>
					<RefreshCw class='jk-icon-xs' aria-hidden='true' />
					<span>Update available - Reload to update</span>
				</button>
			</div>
		</Show>
	)
}
