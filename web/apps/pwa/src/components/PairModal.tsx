import { Modal } from '@jokateko/ui'
import {
	ArrowRight,
	ChevronRight,
	KeyRound,
	Plug,
	QrCode,
	ShieldCheck,
	Trash2,
	X,
} from '@lucide/solid'
import { createEffect, createSignal, For, Show } from 'solid-js'
import type { PairPayload } from '../transport/crypto'
import {
	defaultSignalingUrl,
	parsePairInput,
	validateAuthCode,
	validateSignalingUrl,
} from '../transport/crypto'
import type { SavedWorkspace } from '../workspaces'
import { QrScannerModal } from './QrScannerModal'

export interface ConnectCredentials {
	authCode: string
	signalingUrl: string
	workspaceName: string
}

export interface PairModalProps {
	open: boolean
	onClose: () => void
	initialPair: PairPayload | null
	savedWorkspaces: SavedWorkspace[]
	connecting: boolean
	error: string | null
	onConnect: (creds: ConnectCredentials) => void
	onConnectSaved: (ws: SavedWorkspace) => void
	onRemoveSaved: (id: string) => void
	onDismissPairBanner: () => void
}

/**
 * Dedicated modal for connecting the hosted PWA to a local `jokateko serve --p2p`
 * daemon over WebRTC (auth code, QR scan, or saved workspaces).
 */
export function PairModal(props: PairModalProps) {
	const [mounted, setMounted] = createSignal(false)
	const [authCode, setAuthCode] = createSignal('')
	const [signalingUrl, setSignalingUrl] = createSignal(defaultSignalingUrl())
	const [workspaceName, setWorkspaceName] = createSignal('')
	const [validationError, setValidationError] = createSignal<string | null>(
		null,
	)
	const [scannerOpen, setScannerOpen] = createSignal(false)

	let advancedDetailsEl: HTMLDetailsElement | undefined

	createEffect(
		() => props.open,
		(open) => {
			if (open) {
				setMounted(true)
			}
		},
	)

	// Pre-fill form when opened via `#pair=<base64url>` deep link
	createEffect(
		() => props.initialPair,
		(pair) => {
			if (!pair) return
			setAuthCode(pair.code)
			setSignalingUrl(pair.signal || defaultSignalingUrl())
			setWorkspaceName(pair.name || '')
			setValidationError(null)
		},
	)

	function applyScannedValue(raw: string) {
		const trimmed = raw.trim()
		const pair = parsePairInput(trimmed)
		if (pair) {
			setAuthCode(pair.code)
			setSignalingUrl(pair.signal || defaultSignalingUrl())
			setWorkspaceName(pair.name || '')
			setValidationError(null)
			return
		}
		if (validateAuthCode(trimmed)) {
			setAuthCode(trimmed)
			setValidationError(null)
			return
		}
		setValidationError(
			'Scanned QR code did not contain a valid Jokateko pairing link or 32+ character authentication code.',
		)
	}

	function validateCredentials(): ConnectCredentials | null {
		const code = authCode().trim()
		if (!validateAuthCode(code)) {
			setValidationError(
				'Authentication code must be at least 32 non-whitespace ASCII characters.',
			)
			return null
		}
		const signal = signalingUrl().trim() || defaultSignalingUrl()
		const signalError = validateSignalingUrl(signal)
		if (signalError) {
			if (advancedDetailsEl) {
				advancedDetailsEl.open = true
			}
			setValidationError(signalError)
			return null
		}
		setValidationError(null)
		return {
			authCode: code,
			signalingUrl: signal,
			workspaceName: workspaceName().trim(),
		}
	}

	function handleSubmit(e: SubmitEvent) {
		e.preventDefault()
		const creds = validateCredentials()
		if (!creds) return
		props.onConnect(creds)
	}

	const displayError = () => validationError() || props.error

	return (
		<>
			<Show when={props.open || mounted()}>
				<Modal
					open={props.open}
					onClose={props.onClose}
					onExited={() => {
						if (!props.open) setMounted(false)
					}}
					size='md'
					mobileSheet
					testId='pwa-pair-modal'
					ariaLabelledBy='pwa-pair-modal-title'
				>
					<div class='jk-modal-topbar'>
						<h2 id='pwa-pair-modal-title' class='jk-modal-topbar-title'>
							Remote Connect
						</h2>
						<div class='jk-pwa-modal-topbar-actions'>
							<button
								type='button'
								onClick={() => setScannerOpen(true)}
								class='jk-modal-bar-btn jk-glass-cell jk-pwa-scan-btn'
								data-testid='pwa-scan-qr-btn'
							>
								<QrCode class='jk-icon-sm' aria-hidden='true' />
								<span>Scan QR</span>
							</button>
							<button
								type='button'
								onClick={() => props.onClose()}
								class='jk-modal-win-btn jk-glass-cell'
								aria-label='Close remote connect dialog'
								data-testid='pwa-pair-modal-close'
							>
								<X class='jk-icon-md' aria-hidden='true' />
							</button>
						</div>
					</div>

					<div class='jk-dialog-body jk-modal-grid-body'>
						{/* Deep-link explicit confirmation banner */}
						<Show when={props.initialPair}>
							{(pair) => (
								<section
									class='jk-pwa-pair-banner'
									aria-label='Pairing link detected'
									data-testid='pwa-pair-banner'
								>
									<div class='jk-pwa-pair-banner-copy'>
										<ShieldCheck
											class='jk-icon-md jk-shrink-0'
											aria-hidden='true'
										/>
										<div>
											<strong>
												Pairing link ready
												{pair().name ? ` for ${pair().name}` : ''}
											</strong>
											<p class='jk-field-hint'>
												Review the details below and select Connect to establish
												an end-to-end encrypted WebRTC session with your daemon.
											</p>
										</div>
									</div>
									<button
										type='button'
										onClick={() => props.onDismissPairBanner()}
										class='jk-btn jk-glass-cell jk-pwa-banner-dismiss'
										data-testid='pwa-pair-banner-dismiss'
									>
										Dismiss
									</button>
								</section>
							)}
						</Show>

						<Show when={displayError()}>
							{(msg) => (
								<div
									class='jk-grid-alert'
									role='alert'
									data-testid='pwa-connect-error'
								>
									<span>{msg()}</span>
								</div>
							)}
						</Show>

						<p class='jk-pwa-modal-hint'>
							Paste the Auth Code from <code class='jk-mono'>jokateko</code> (or
							scan the QR code) and click Connect.
						</p>

						<form
							onSubmit={handleSubmit}
							class='jk-pwa-form'
							data-testid='pwa-connect-form'
							novalidate
						>
							<div class='jk-grid-field'>
								<label for='pwa-auth-code' class='jk-grid-field-label'>
									<span>Authentication Code (32+ chars)</span>
									<KeyRound class='jk-icon-xs' aria-hidden='true' />
								</label>
								<input
									id='pwa-auth-code'
									name='authCode'
									type='password'
									autocomplete='off'
									spellcheck={false}
									placeholder='Paste Auth Code from jokateko'
									value={authCode()}
									onInput={(e) => setAuthCode(e.currentTarget.value)}
									class='jk-grid-field-control jk-mono'
									data-testid='pwa-auth-code-input'
									required
								/>
							</div>

							<div class='jk-pwa-form-actions'>
								<button
									type='submit'
									disabled={props.connecting}
									class='jk-btn jk-glass-cell jk-pwa-connect-submit'
									data-variant='cell'
									data-testid='pwa-connect-submit'
								>
									<Plug class='jk-icon-sm' aria-hidden='true' />
									<span>{props.connecting ? 'Connecting...' : 'Connect'}</span>
									<ArrowRight class='jk-icon-sm' aria-hidden='true' />
								</button>
							</div>

							<details
								ref={(el) => {
									advancedDetailsEl = el
								}}
								class='jk-pwa-advanced'
								data-testid='pwa-advanced-settings'
							>
								<summary
									class='jk-pwa-advanced-summary jk-glass-cell'
									data-testid='pwa-advanced-summary'
								>
									<ChevronRight
										class='jk-icon-xs jk-pwa-advanced-chevron'
										aria-hidden='true'
									/>
									<span>Advanced</span>
								</summary>

								<div class='jk-grid-field'>
									<label for='pwa-signaling-url' class='jk-grid-field-label'>
										<span>Signaling Relay URL</span>
									</label>
									<input
										id='pwa-signaling-url'
										name='signalingUrl'
										type='url'
										placeholder={defaultSignalingUrl()}
										value={signalingUrl()}
										onInput={(e) => setSignalingUrl(e.currentTarget.value)}
										class='jk-grid-field-control jk-mono'
										data-testid='pwa-signaling-url-input'
									/>
								</div>

								<div class='jk-grid-field'>
									<label for='pwa-workspace-name' class='jk-grid-field-label'>
										<span>Workspace Label (optional)</span>
									</label>
									<input
										id='pwa-workspace-name'
										name='workspaceName'
										type='text'
										placeholder='e.g. Work Laptop — Jokateko'
										value={workspaceName()}
										onInput={(e) => setWorkspaceName(e.currentTarget.value)}
										class='jk-grid-field-control'
										data-testid='pwa-workspace-name-input'
									/>
								</div>
							</details>
						</form>

						{/* Saved Workspaces */}
						<Show when={props.savedWorkspaces.length > 0}>
							<div class='jk-pwa-saved' data-testid='pwa-saved-workspaces'>
								<div class='jk-pwa-saved-head'>
									<h3 class='jk-section-label'>Saved Workspaces</h3>
								</div>
								<ul class='jk-pwa-saved-list'>
									<For each={props.savedWorkspaces} keyed={(ws) => ws.id}>
										{(ws) => (
											<li
												class='jk-pwa-saved-row'
												data-testid={`pwa-saved-workspace-${ws().id}`}
											>
												<button
													type='button'
													onClick={() => props.onConnectSaved(ws())}
													disabled={props.connecting}
													class='jk-pwa-saved-connect jk-glass-cell'
													data-testid='pwa-saved-connect-btn'
												>
													<strong>{ws().name}</strong>
													<span class='jk-mono jk-pwa-saved-meta'>
														{ws().signalingUrl || defaultSignalingUrl()}
													</span>
												</button>
												<button
													type='button'
													onClick={() => props.onRemoveSaved(ws().id)}
													class='jk-modal-win-btn jk-glass-cell'
													aria-label={`Remove saved workspace ${ws().name}`}
													data-testid='pwa-saved-remove-btn'
												>
													<Trash2 class='jk-icon-xs' aria-hidden='true' />
												</button>
											</li>
										)}
									</For>
								</ul>
							</div>
						</Show>
					</div>

					<div class='jk-task-detail-footer' data-justify='end'>
						<button
							type='button'
							onClick={() => props.onClose()}
							class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
							data-testid='pwa-pair-modal-cancel'
						>
							Close
						</button>
					</div>
				</Modal>
			</Show>

			<QrScannerModal
				open={scannerOpen()}
				onClose={() => setScannerOpen(false)}
				onDetected={applyScannedValue}
			/>
		</>
	)
}
