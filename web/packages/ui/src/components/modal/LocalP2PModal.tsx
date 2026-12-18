import {
	Check,
	Copy,
	Eye,
	EyeOff,
	Link2,
	RefreshCw,
	ShieldAlert,
	Wifi,
	WifiOff,
	X,
} from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import * as v from 'valibot'
import {
	LocalP2PRotateResultSchema,
	type LocalP2PStatus,
	LocalP2PStatusSchema,
} from '../../schemas/p2p'
import { getTransport } from '../../transport'
import { CopyButton } from '../../ui/CopyButton'
import { formatBrowserDateTime } from '../../utils/date'
import { t, tf, uiLocale } from '../../utils/i18n'
import { encodeQrSvg } from '../../utils/qr'
import { Modal } from '../common/Modal'

export interface LocalP2PModalProps {
	open: boolean
	onClose: () => void
	initialStatus?: LocalP2PStatus | null
	onStatusUpdate?: (status: LocalP2PStatus) => void
}

function maskAuthCode(code: string): string {
	if (!code) return ''
	if (code.length <= 8) return '•'.repeat(code.length)
	return `${code.slice(0, 4)}${'•'.repeat(Math.max(16, code.length - 8))}${code.slice(-4)}`
}

export function LocalP2PModal(props: LocalP2PModalProps) {
	const [mounted, setMounted] = createSignal(false)
	const [status, setStatus] = createSignal<LocalP2PStatus | null>(null)
	const [revealed, setRevealed] = createSignal(false)
	const [confirmingRotate, setConfirmingRotate] = createSignal(false)
	const [rotating, setRotating] = createSignal(false)
	const [errorMsg, setErrorMsg] = createSignal<string | null>(null)

	async function refreshStatus(signal?: AbortSignal) {
		if (getTransport().mode !== 'live') return
		try {
			const res = await getTransport().request(
				'GET',
				'/api/local/p2p/status',
				undefined,
				signal,
			)
			if (signal?.aborted) return
			if (!res.ok) {
				setErrorMsg(`HTTP ${res.status}`)
				return
			}
			const parsed = v.safeParse(LocalP2PStatusSchema, res.data)
			if (!parsed.success) {
				setErrorMsg('Invalid P2P status payload')
				return
			}
			setErrorMsg(null)
			setStatus(parsed.output)
			props.onStatusUpdate?.(parsed.output)
		} catch (err) {
			if (!signal?.aborted) {
				setErrorMsg(err instanceof Error ? err.message : String(err))
			}
		}
	}

	createEffect(
		() => props.open,
		(open) => {
			if (!open) {
				setRevealed(false)
				setConfirmingRotate(false)
				return
			}
			setMounted(true)
			if (props.initialStatus) {
				setStatus(props.initialStatus)
			}
			const controller = new AbortController()
			void refreshStatus(controller.signal)
			return () => controller.abort()
		},
	)

	const qrTarget = createMemo(() => {
		const s = status()
		return s?.pair_url || s?.auth_code || ''
	})

	const qrSvg = createMemo(() => {
		const target = qrTarget()
		if (!target) return null
		try {
			return encodeQrSvg(target, { ecc: 'L', quietZone: 3 })
		} catch {
			return null
		}
	})

	const displayedCode = createMemo(() => {
		const code = status()?.auth_code ?? ''
		if (!code) return ''
		return revealed() ? code : maskAuthCode(code)
	})

	async function handleConfirmRotate() {
		if (rotating() || getTransport().mode !== 'live') return
		setRotating(true)
		setErrorMsg(null)
		try {
			const res = await getTransport().request('POST', '/api/local/p2p/rotate')
			if (!res.ok) {
				setErrorMsg(`HTTP ${res.status}`)
				return
			}
			const parsed = v.safeParse(LocalP2PRotateResultSchema, res.data)
			if (parsed.success) {
				setStatus((prev) => ({
					enabled: prev?.enabled ?? true,
					signaling_url: prev?.signaling_url,
					signaling_connected: prev?.signaling_connected ?? false,
					push_enabled: prev?.push_enabled ?? false,
					push_subscriptions: 0,
					created_at: prev?.created_at,
					auth_code: parsed.output.auth_code,
					pair_url: parsed.output.pair_url,
					rotated_at: parsed.output.rotated_at,
					peers: [],
				}))
			}
			setConfirmingRotate(false)
			await refreshStatus()
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err))
		} finally {
			setRotating(false)
		}
	}

	return (
		<Show when={props.open || mounted()}>
			<Modal
				open={props.open}
				onClose={props.onClose}
				onExited={() => {
					if (!props.open) {
						setMounted(false)
					}
				}}
				size='md'
				mobileSheet
				testId='local-p2p-modal'
				ariaLabel={t('arial_p2p_modal')}
			>
				<div class='jk-modal-topbar'>
					<div class='jk-task-detail-meta-strip no-scrollbar'>
						<h2 class='jk-modal-topbar-title'>{t('p2p_modal_title')}</h2>
						<Show when={status()}>
							{(s) => (
								<span
									class='jk-modal-cell jk-p2p-sig-cell'
									data-connected={s().signaling_connected ? 'true' : 'false'}
									data-testid='p2p-signaling-status'
								>
									<Show
										when={s().signaling_connected}
										fallback={<WifiOff class='jk-icon-xs' aria-hidden='true' />}
									>
										<Wifi class='jk-icon-xs' aria-hidden='true' />
									</Show>
									<span>
										{s().signaling_connected
											? t('p2p_signaling_connected')
											: t('p2p_signaling_offline')}
									</span>
								</span>
							)}
						</Show>
					</div>

					<button
						type='button'
						onClick={() => props.onClose()}
						class='jk-modal-win-btn jk-glass-cell'
						aria-label={t('arial_close_modal')}
						data-testid='local-p2p-modal-close'
					>
						<X class='jk-icon-md' aria-hidden='true' />
					</button>
				</div>

				<div class='jk-dialog-body jk-modal-grid-body'>
					<Show when={errorMsg()}>
						{(msg) => (
							<div
								class='jk-grid-alert'
								role='alert'
								data-testid='p2p-modal-error'
							>
								<ShieldAlert
									class='jk-icon-sm jk-shrink-0'
									aria-hidden='true'
								/>
								<span>{msg()}</span>
							</div>
						)}
					</Show>

					<div class='jk-modal-band'>
						<p class='jk-muted'>{t('p2p_modal_subtitle')}</p>
					</div>

					{/* QR Pairing Panel */}
					<Show when={qrSvg()}>
						{(qr) => (
							<div class='jk-p2p-qr-band'>
								<div class='jk-p2p-qr-frame'>
									<svg
										viewBox={qr().viewBox}
										class='jk-p2p-qr-svg'
										role='img'
										aria-label={t('arial_p2p_qr')}
										data-testid='p2p-qr-svg'
										shape-rendering='crispEdges'
									>
										<rect width='100%' height='100%' fill='#ffffff' />
										<path d={qr().path} fill='#0f172a' />
									</svg>
								</div>
								<div class='jk-p2p-qr-info'>
									<p class='jk-field-hint'>{t('p2p_scan_qr_hint')}</p>
									<Show when={status()?.pair_url}>
										{(pairUrl) => (
											<CopyButton
												text={() => pairUrl()}
												className='jk-btn jk-glass-cell jk-p2p-action-btn'
												testId='p2p-copy-pair-link'
												label={
													<>
														<Link2 class='jk-icon-sm' aria-hidden='true' />
														<span>{t('p2p_copy_pair_link')}</span>
													</>
												}
												copiedLabel={
													<>
														<Check class='jk-icon-sm' aria-hidden='true' />
														<span>{t('copied')}</span>
													</>
												}
											/>
										)}
									</Show>
								</div>
							</div>
						)}
					</Show>

					{/* Auth Code Band */}
					<div class='jk-task-detail-bar'>
						<span class='jk-section-label jk-task-detail-bar-label'>
							{t('p2p_auth_code_label')}
						</span>
						<div class='jk-p2p-code-bar-actions'>
							<button
								type='button'
								onClick={() => setRevealed((prev) => !prev)}
								class='jk-modal-bar-btn jk-glass-cell'
								aria-pressed={revealed() ? 'true' : 'false'}
								data-testid='p2p-toggle-reveal'
							>
								<Show
									when={revealed()}
									fallback={<Eye class='jk-icon-xs' aria-hidden='true' />}
								>
									<EyeOff class='jk-icon-xs' aria-hidden='true' />
								</Show>
								<span>
									{revealed() ? t('p2p_hide_code') : t('p2p_reveal_code')}
								</span>
							</button>
							<CopyButton
								text={() => status()?.auth_code ?? ''}
								className='jk-modal-bar-btn jk-glass-cell'
								testId='p2p-copy-code'
								label={
									<>
										<Copy class='jk-icon-xs' aria-hidden='true' />
										<span>{t('p2p_copy_code')}</span>
									</>
								}
								copiedLabel={
									<>
										<Check class='jk-icon-xs' aria-hidden='true' />
										<span>{t('copied')}</span>
									</>
								}
							/>
						</div>
					</div>
					<div class='jk-p2p-code-band'>
						<code
							class='jk-p2p-code-value jk-mono'
							data-revealed={revealed() ? 'true' : 'false'}
							data-testid='p2p-auth-code'
						>
							{displayedCode()}
						</code>
					</div>

					{/* Connected Peers Band */}
					<div class='jk-task-detail-bar'>
						<span class='jk-section-label jk-task-detail-bar-label'>
							{tf('p2p_connected_peers', {
								count: status()?.peers.length ?? 0,
							})}
						</span>
					</div>
					<Show
						when={(status()?.peers.length ?? 0) > 0}
						fallback={
							<div class='jk-modal-band' data-testid='p2p-no-peers'>
								<span class='jk-subtle'>{t('p2p_no_peers')}</span>
							</div>
						}
					>
						<ul class='jk-p2p-peer-list' data-testid='p2p-peer-list'>
							<For each={status()?.peers ?? []} keyed={(peer) => peer.id}>
								{(peer) => (
									<li
										class='jk-p2p-peer-row'
										data-testid={`p2p-peer-${peer().id}`}
									>
										<div class='jk-p2p-peer-info'>
											<strong class='jk-p2p-peer-name'>
												{peer().device_name || peer().id}
											</strong>
											<span class='jk-mono jk-p2p-peer-meta'>
												{formatBrowserDateTime(peer().connected_at, uiLocale())}
											</span>
										</div>
										<span
											class='jk-badge'
											data-size='xs'
											data-variant={
												peer().connection_type === 'direct'
													? 'success'
													: 'warning'
											}
										>
											{peer().connection_type === 'direct'
												? t('p2p_ice_direct')
												: peer().connection_type === 'relay'
													? t('p2p_ice_relay')
													: peer().connection_type}
										</span>
									</li>
								)}
							</For>
						</ul>
					</Show>

					{/* Inline Rotate Confirmation Band */}
					<Show when={confirmingRotate()}>
						<div
							class='jk-p2p-confirm-band'
							data-testid='p2p-rotate-confirm-box'
						>
							<p class='jk-p2p-confirm-text'>{t('p2p_rotate_confirm')}</p>
							<div class='jk-p2p-confirm-actions'>
								<button
									type='button'
									onClick={() => setConfirmingRotate(false)}
									disabled={rotating()}
									class='jk-btn jk-glass-cell'
									data-testid='p2p-rotate-cancel'
								>
									{t('cancel')}
								</button>
								<button
									type='button'
									onClick={() => void handleConfirmRotate()}
									disabled={rotating()}
									class='jk-btn jk-glass-cell jk-p2p-danger-btn'
									data-testid='p2p-rotate-confirm'
								>
									<RefreshCw class='jk-icon-xs' aria-hidden='true' />
									<span>
										{rotating() ? t('p2p_rotating_code') : t('p2p_rotate_code')}
									</span>
								</button>
							</div>
						</div>
					</Show>
				</div>

				<div class='jk-task-detail-footer'>
					<button
						type='button'
						onClick={() => setConfirmingRotate(true)}
						disabled={rotating() || confirmingRotate()}
						class='jk-modal-footer-btn jk-modal-footer-danger jk-glass-cell'
						data-testid='p2p-rotate-code'
					>
						<RefreshCw class='jk-icon-xs' aria-hidden='true' />
						<span>
							{rotating() ? t('p2p_rotating_code') : t('p2p_rotate_code')}
						</span>
					</button>
					<button
						type='button'
						onClick={() => props.onClose()}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						data-testid='p2p-modal-done'
					>
						{t('close')}
					</button>
				</div>
			</Modal>
		</Show>
	)
}
