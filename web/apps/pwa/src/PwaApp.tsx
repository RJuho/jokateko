import { App, initReededGlassEngine, resetTransport } from '@jokateko/ui'
import { Bell, BellOff, LogOut, Radio } from '@lucide/solid'
import { createEffect, createSignal, For, onSettled, Show } from 'solid-js'
import { type ConnectCredentials, LandingView } from './components/LandingView'
import { UpdateTopBar } from './components/UpdateTopBar'
import {
	decodeBase64Url,
	defaultSignalingUrl,
	encodeBase64Url,
	type PairPayload,
	parsePairInput,
} from './transport/crypto'
import {
	createWebRtcTransport,
	type WebRtcTransport,
} from './transport/webrtcTransport'
import { initPwaUpdates, type PwaUpdateController } from './updates'
import {
	loadSavedWorkspaces,
	removeWorkspace,
	type SavedWorkspace,
	saveWorkspace,
} from './workspaces'

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength)
	copy.set(bytes)
	return copy.buffer
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
	if (!buf) return ''
	return encodeBase64Url(new Uint8Array(buf))
}

export function PwaApp() {
	const [activeTransport, setActiveTransport] =
		createSignal<WebRtcTransport | null>(null)
	const [activeWorkspaceId, setActiveWorkspaceId] = createSignal('')
	const [savedWorkspaces, setSavedWorkspaces] = createSignal<SavedWorkspace[]>(
		loadSavedWorkspaces(),
	)
	const [initialPair, setInitialPair] = createSignal<PairPayload | null>(null)
	const [connecting, setConnecting] = createSignal(false)
	const [errorMsg, setErrorMsg] = createSignal<string | null>(null)
	const [pushSubscribed, setPushSubscribed] = createSignal(false)
	const [pushBusy, setPushBusy] = createSignal(false)
	const [updateController, setUpdateController] =
		createSignal<PwaUpdateController | null>(null)

	const updateAvailable = () => updateController()?.updateAvailable() ?? false

	// Initialize SW update manager, deep-link `#pair=` parser, and notification click routing
	onSettled(() => {
		const ctrl = initPwaUpdates()
		setUpdateController(ctrl)

		// Parse deep-link pairing payload from URL hash once on startup
		if (
			typeof window !== 'undefined'
			&& window.location.hash.includes('pair=')
		) {
			const parsed = parsePairInput(window.location.hash)
			// Scrub secret auth code from browser address bar unconditionally (even if malformed)
			window.history.replaceState(null, '', '/')
			if (parsed) {
				setInitialPair(parsed)
			}
		}

		// Handle notificationclick navigation messages from the Service Worker
		const handleSwNavigate = (event: MessageEvent) => {
			const data = event.data as { type?: string; url?: string } | null
			if (data?.type === 'P2P_NAVIGATE' && typeof data.url === 'string') {
				const hashIdx = data.url.indexOf('#')
				if (hashIdx >= 0) {
					window.location.hash = data.url.slice(hashIdx)
				}
			}
		}
		if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
			navigator.serviceWorker.addEventListener('message', handleSwNavigate)
		}

		return () => {
			ctrl.dispose()
			setUpdateController(null)
			if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
				navigator.serviceWorker.removeEventListener('message', handleSwNavigate)
			}
			activeTransport()?.disconnect()
		}
	})

	// Enable Liquid Glass spotlight engine on LandingView (App mounts its own when connected)
	createEffect(
		() => activeTransport() === null,
		(onLanding) => {
			if (!onLanding) return
			const cleanup = initReededGlassEngine()
			return () => cleanup()
		},
	)

	// Detect existing Web Push subscription when a P2P session connects
	createEffect(
		() => [activeTransport() !== null, updateController()] as const,
		([connected, ctrl]) => {
			if (!connected) {
				setPushSubscribed(false)
				return
			}
			const reg = ctrl?.getRegistration()
			if (!reg?.pushManager) {
				setPushSubscribed(false)
				return
			}
			void reg.pushManager
				.getSubscription()
				.then((sub) => setPushSubscribed(Boolean(sub)))
				.catch(() => setPushSubscribed(false))
		},
	)

	function finalizeConnection(
		transport: WebRtcTransport,
		creds: ConnectCredentials,
		project: string,
	) {
		const name = creds.workspaceName || project || 'Jokateko Workspace'
		const updated = saveWorkspace({
			name,
			authCode: creds.authCode,
			signalingUrl: creds.signalingUrl,
		})
		setSavedWorkspaces(updated)
		setActiveWorkspaceId(updated[0]?.id ?? '')
		setInitialPair(null)
		setErrorMsg(null)
		setActiveTransport(transport)
	}

	async function handleConnect(creds: ConnectCredentials) {
		if (connecting()) return
		setConnecting(true)
		setErrorMsg(null)

		let transport: WebRtcTransport | null = null
		try {
			transport = createWebRtcTransport({
				authCode: creds.authCode,
				signalingUrl: creds.signalingUrl,
			})
			const info = await transport.connect()
			finalizeConnection(transport, creds, info.project)
		} catch (err) {
			transport?.disconnect()
			setErrorMsg(err instanceof Error ? err.message : String(err))
		} finally {
			setConnecting(false)
		}
	}

	function handleConnectSaved(ws: SavedWorkspace) {
		void handleConnect({
			authCode: ws.authCode,
			signalingUrl: ws.signalingUrl.trim() || defaultSignalingUrl(),
			workspaceName: ws.name,
		})
	}

	function handleRemoveSaved(id: string) {
		setSavedWorkspaces(removeWorkspace(id))
	}

	function handleDisconnect() {
		const current = activeTransport()
		current?.disconnect()
		resetTransport()
		setActiveTransport(null)
		setActiveWorkspaceId('')
		setPushSubscribed(false)
		if (typeof window !== 'undefined') {
			window.history.replaceState(null, '', '/')
		}
	}

	function handleSwitchWorkspace(targetId: string) {
		if (!targetId || targetId === activeWorkspaceId()) return
		const target = savedWorkspaces().find((w) => w.id === targetId)
		if (!target) return
		handleDisconnect()
		handleConnectSaved(target)
	}

	async function handleTogglePush() {
		const transport = activeTransport()
		if (!transport || pushBusy()) return

		if (
			typeof Notification === 'undefined'
			|| typeof navigator === 'undefined'
			|| !('serviceWorker' in navigator)
		) {
			setErrorMsg('Web Push notifications are not supported in this browser.')
			return
		}

		setPushBusy(true)
		try {
			const reg =
				updateController()?.getRegistration()
				?? (await navigator.serviceWorker.ready)
			if (!reg?.pushManager) {
				throw new Error('PushManager unavailable')
			}

			const existing = await reg.pushManager.getSubscription()
			if (existing) {
				await transport.unregisterPushSubscription(existing.endpoint)
				await existing.unsubscribe()
				setPushSubscribed(false)
				return
			}

			const perm = await Notification.requestPermission()
			if (perm !== 'granted') {
				return
			}

			const vapid = await transport.pushVapidKey()
			if (!vapid.enabled || !vapid.publicKey) {
				throw new Error('Web Push is disabled on this daemon')
			}

			const appServerKey = toArrayBuffer(decodeBase64Url(vapid.publicKey))
			const sub = await reg.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: appServerKey,
			})

			const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'))
			const auth = arrayBufferToBase64Url(sub.getKey('auth'))
			await transport.registerPushSubscription({
				endpoint: sub.endpoint,
				p256dh,
				auth,
			})
			setPushSubscribed(true)
		} catch (err) {
			console.warn('[PWA Push]', err)
		} finally {
			setPushBusy(false)
		}
	}

	const connTypeLabel = () => {
		const ct = activeTransport()?.connectionType()
		if (ct === 'direct') return 'Direct'
		if (ct === 'relay') return 'TURN'
		return 'P2P'
	}

	return (
		<Show
			when={activeTransport()}
			fallback={
				<div class='jk-pwa-shell'>
					<UpdateTopBar
						visible={updateAvailable()}
						onReload={() => updateController()?.applyUpdate()}
					/>
					<LandingView
						initialPair={initialPair()}
						savedWorkspaces={savedWorkspaces()}
						connecting={connecting()}
						error={errorMsg()}
						onConnect={(creds) => void handleConnect(creds)}
						onConnectSaved={handleConnectSaved}
						onRemoveSaved={handleRemoveSaved}
						onDismissPairBanner={() => setInitialPair(null)}
					/>
				</div>
			}
		>
			{(transport) => (
				<App
					transport={transport()}
					topSlot={
						<UpdateTopBar
							visible={updateAvailable()}
							onReload={() => updateController()?.applyUpdate()}
						/>
					}
					headerSlot={
						<>
							<span
								class='jk-pwa-conn-cell'
								data-ice={transport().connectionType()}
								data-testid='pwa-connection-type'
							>
								<Radio class='jk-icon-xs' aria-hidden='true' />
								<span>{connTypeLabel()}</span>
							</span>
							<Show when={savedWorkspaces().length > 1}>
								<select
									class='jk-pwa-ws-select'
									aria-label='Switch workspace'
									value={activeWorkspaceId()}
									onChange={(e) => handleSwitchWorkspace(e.currentTarget.value)}
									data-testid='pwa-workspace-switcher'
								>
									<For each={savedWorkspaces()} keyed={(w) => w.id}>
										{(ws) => <option value={ws().id}>{ws().name}</option>}
									</For>
								</select>
							</Show>
							<button
								type='button'
								onClick={() => void handleTogglePush()}
								disabled={pushBusy()}
								class='jk-btn jk-theme-btn jk-glass-cell'
								data-variant='cell'
								aria-pressed={pushSubscribed() ? 'true' : 'false'}
								aria-label={
									pushSubscribed()
										? 'Disable Decision push notifications'
										: 'Enable Decision push notifications'
								}
								title={
									pushSubscribed()
										? 'Decision push notifications enabled'
										: 'Enable Decision push notifications'
								}
								data-testid='pwa-push-toggle'
							>
								<Show
									when={pushSubscribed()}
									fallback={<BellOff class='jk-icon-md' aria-hidden='true' />}
								>
									<Bell class='jk-icon-md' aria-hidden='true' />
								</Show>
							</button>
							<button
								type='button'
								onClick={handleDisconnect}
								class='jk-btn jk-theme-btn jk-glass-cell'
								data-variant='cell'
								aria-label='Disconnect P2P workspace'
								title='Disconnect P2P workspace'
								data-testid='pwa-disconnect-btn'
							>
								<LogOut class='jk-icon-md' aria-hidden='true' />
							</button>
						</>
					}
				/>
			)}
		</Show>
	)
}
