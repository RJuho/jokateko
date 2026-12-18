import { CopyButton, logoSrc, ThemeToggle } from '@jokateko/ui'
import {
	BookOpen,
	CalendarDays,
	Check,
	Columns3,
	Copy,
	ExternalLink,
	Layers,
	MessageSquare,
	Plug,
	Terminal,
	Trash2,
} from '@lucide/solid'
import {
	createEffect,
	createSignal,
	For,
	Match,
	onSettled,
	Show,
	Switch,
} from 'solid-js'
import { defaultSignalingUrl, type PairPayload } from '../transport/crypto'
import type { SavedWorkspace } from '../workspaces'
import {
	FEATURE_TABS,
	type FeatureTabId,
	resolveNextTabIndex,
} from './featureTabs'
import { type ConnectCredentials, PairModal } from './PairModal'

export type { ConnectCredentials }

export interface LandingViewProps {
	initialPair: PairPayload | null
	savedWorkspaces: SavedWorkspace[]
	connecting: boolean
	error: string | null
	onConnect: (creds: ConnectCredentials) => void
	onConnectSaved: (ws: SavedWorkspace) => void
	onRemoveSaved: (id: string) => void
	onDismissPairBanner: () => void
}

const INSTALL_CMD = 'curl -fsSL https://jokateko.dev/install.sh | sh'
const GITHUB_URL = 'https://github.com/RJuho/jokateko'

function FeatureTabIcon(props: { id: FeatureTabId }) {
	return (
		<Switch fallback={<Columns3 class='jk-icon-sm' aria-hidden='true' />}>
			<Match when={props.id === 'calendar'}>
				<CalendarDays class='jk-icon-sm' aria-hidden='true' />
			</Match>
			<Match when={props.id === 'decisions'}>
				<MessageSquare class='jk-icon-sm' aria-hidden='true' />
			</Match>
			<Match when={props.id === 'strategies'}>
				<Layers class='jk-icon-sm' aria-hidden='true' />
			</Match>
			<Match when={props.id === 'glossary'}>
				<BookOpen class='jk-icon-sm' aria-hidden='true' />
			</Match>
		</Switch>
	)
}

export function LandingView(props: LandingViewProps) {
	const [activeFeature, setActiveFeature] = createSignal<FeatureTabId>('tasks')
	const [pairModalOpen, setPairModalOpen] = createSignal(false)
	const [isDesktop, setIsDesktop] = createSignal(true)

	let tablistEl: HTMLDivElement | undefined
	const tabButtons = new Map<FeatureTabId, HTMLButtonElement>()

	// Track responsive desktop/mobile tablist orientation
	onSettled(() => {
		if (
			typeof window === 'undefined'
			|| typeof window.matchMedia !== 'function'
		) {
			return
		}
		const mq = window.matchMedia('(min-width: 768px)')
		setIsDesktop(mq.matches)
		const handleChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
		mq.addEventListener('change', handleChange)
		return () => mq.removeEventListener('change', handleChange)
	})

	// Open Remote Connect modal automatically on `#pair=` deep link
	createEffect(
		() => props.initialPair,
		(pair) => {
			if (pair) {
				setPairModalOpen(true)
			}
		},
	)

	function selectFeatureTab(id: FeatureTabId, moveFocus: boolean) {
		setActiveFeature(id)
		const btn = tabButtons.get(id)
		if (!btn) return
		if (moveFocus) {
			btn.focus()
		}
		// Keep mobile horizontal tab strip centered on the selected tab without shifting page scroll
		if (
			!isDesktop()
			&& tablistEl
			&& tablistEl.scrollWidth > tablistEl.clientWidth
		) {
			const targetLeft =
				btn.offsetLeft - (tablistEl.clientWidth - btn.clientWidth) / 2
			tablistEl.scrollTo({
				left: Math.max(0, targetLeft),
				behavior: 'smooth',
			})
		}
	}

	function handleTabKeyDown(e: KeyboardEvent, currentIndex: number) {
		const orientation = isDesktop() ? 'vertical' : 'horizontal'
		const nextIndex = resolveNextTabIndex(
			currentIndex,
			e.key,
			FEATURE_TABS.length,
			orientation,
		)
		if (nextIndex === null) return
		e.preventDefault()
		const nextTab = FEATURE_TABS[nextIndex]
		if (nextTab) {
			selectFeatureTab(nextTab.id, true)
		}
	}

	return (
		<div class='jk-pwa-landing' data-testid='pwa-landing'>
			{/* Full-Width Swiss Grid Top Navigation Bar */}
			<header class='jk-pwa-topbar'>
				<div class='jk-pwa-topbar-brand'>
					<img
						src={logoSrc}
						alt=''
						aria-hidden='true'
						class='jk-pwa-topbar-logo'
					/>
					<span class='jk-pwa-topbar-title'>Jokateko</span>
				</div>

				<nav class='jk-pwa-topbar-actions no-scrollbar' aria-label='Primary'>
					<button
						type='button'
						onClick={() => setPairModalOpen(true)}
						class='jk-btn jk-glass-cell jk-pwa-nav-cell'
						data-variant='cell'
						data-testid='pwa-open-pair-modal'
					>
						<Plug class='jk-icon-xs' aria-hidden='true' />
						<span>Remote Connect</span>
					</button>
					<a
						href='/jokateko/'
						class='jk-btn jk-glass-cell jk-pwa-nav-cell'
						data-variant='cell'
						data-testid='pwa-nav-demo-link'
					>
						<span>Live Demo</span>
						<ExternalLink class='jk-icon-xs' aria-hidden='true' />
					</a>
					<a
						href={GITHUB_URL}
						target='_blank'
						rel='noopener noreferrer'
						class='jk-btn jk-glass-cell jk-pwa-nav-cell'
						data-variant='cell'
						data-testid='pwa-nav-github'
					>
						<span>GitHub</span>
						<ExternalLink class='jk-icon-xs' aria-hidden='true' />
					</a>
					<ThemeToggle testId='pwa-landing-theme-toggle' />
				</nav>
			</header>

			{/* Scrollable 4-Band Swiss Grid Frame (shares .jk-docs-page + .jk-docs-frame) */}
			<div class='jk-shell-scroll'>
				<main class='jk-docs-page'>
					<div class='jk-docs-frame'>
						{/* Band 1: Welcome / Landing Hero */}
						<section
							class='jk-pwa-band jk-pwa-hero'
							aria-labelledby='pwa-hero-heading'
							data-testid='pwa-hero-band'
						>
							<div class='jk-pwa-hero-mark'>
								<img
									src={logoSrc}
									alt=''
									aria-hidden='true'
									class='jk-pwa-hero-logo'
								/>
							</div>

							<h1 id='pwa-hero-heading' class='jk-pwa-hero-title'>
								Jokateko
							</h1>

							<p class='jk-pwa-hero-copy'>
								A local, Markdown-driven Kanban board for developers and their
								AI agents.
							</p>

							<div class='jk-pwa-hero-actions'>
								<a
									href='/jokateko/'
									class='jk-btn jk-pwa-primary-cta'
									data-variant='primary'
									data-testid='pwa-demo-link'
								>
									<span>Live Demo</span>
									<ExternalLink class='jk-icon-xs' aria-hidden='true' />
								</a>
							</div>

							<div class='jk-pwa-install-box' data-testid='pwa-install-box'>
								<span class='jk-pwa-install-prompt' aria-hidden='true'>
									<Terminal class='jk-icon-xs' />
								</span>
								<code class='jk-pwa-install-code jk-mono'>{INSTALL_CMD}</code>
								<CopyButton
									text={INSTALL_CMD}
									className='jk-glass-cell jk-pwa-copy-cmd'
									testId='pwa-copy-install-cmd'
									ariaLabel='Copy install command'
									label={
										<>
											<Copy class='jk-icon-xs' aria-hidden='true' />
											<span>Copy</span>
										</>
									}
									copiedLabel={
										<>
											<Check class='jk-icon-xs' aria-hidden='true' />
											<span>Copied</span>
										</>
									}
								/>
							</div>
						</section>

						{/* Band 2: Tabbed Features */}
						<section
							class='jk-pwa-band jk-pwa-features'
							aria-labelledby='pwa-features-heading'
							data-testid='pwa-features-band'
						>
							<div class='jk-pwa-band-header'>
								<h2 id='pwa-features-heading' class='jk-section-label'>
									Workspace Views
								</h2>
								<span class='jk-pwa-band-hint jk-mono'>.jokateko/</span>
							</div>

							<div class='jk-pwa-features-grid'>
								<div
									ref={(el) => {
										tablistEl = el
									}}
									role='tablist'
									aria-label='Jokateko features'
									aria-orientation={isDesktop() ? 'vertical' : 'horizontal'}
									class='jk-pwa-tablist no-scrollbar'
								>
									<For each={FEATURE_TABS}>
										{(tab, idx) => {
											const isSelected = () => activeFeature() === tab.id
											return (
												<button
													ref={(el) => {
														tabButtons.set(tab.id, el)
													}}
													id={`feature-tab-${tab.id}`}
													type='button'
													role='tab'
													aria-selected={isSelected() ? 'true' : 'false'}
													tabindex={isSelected() ? 0 : -1}
													data-glass-active={isSelected() ? 'true' : undefined}
													data-testid={`feature-tab-${tab.id}`}
													class='jk-glass-cell jk-pwa-tab'
													onClick={() => selectFeatureTab(tab.id, false)}
													onKeyDown={(e) => handleTabKeyDown(e, idx())}
												>
													<span
														class='jk-pwa-tab-indicator'
														aria-hidden='true'
													/>
													<FeatureTabIcon id={tab.id} />
													<span>{tab.label}</span>
												</button>
											)
										}}
									</For>
								</div>

								<div class='jk-pwa-feature-panels'>
									<For each={FEATURE_TABS}>
										{(tab) => {
											const isSelected = () => activeFeature() === tab.id
											return (
												<div
													role='tabpanel'
													aria-labelledby={`feature-tab-${tab.id}`}
													aria-hidden={isSelected() ? undefined : 'true'}
													inert={!isSelected()}
													tabindex={isSelected() ? 0 : undefined}
													data-active={isSelected() ? 'true' : undefined}
													data-testid={`feature-panel-${tab.id}`}
													class='jk-pwa-feature-panel'
												>
													<div class='jk-pwa-feature-panel-inner'>
														<div class='jk-pwa-feature-intro'>
															<span class='jk-pwa-feature-path jk-mono'>
																{tab.pathHint}
															</span>
															<h3 class='jk-pwa-feature-headline'>
																{tab.headline}
															</h3>
															<p class='jk-pwa-feature-summary'>
																{tab.summary}
															</p>
														</div>

														<div class='jk-pwa-cell-grid'>
															<For each={tab.highlights}>
																{(item) => (
																	<div class='jk-pwa-cell-card'>
																		<strong>{item.title}</strong>
																		<span>{item.detail}</span>
																	</div>
																)}
															</For>
														</div>
													</div>
												</div>
											)
										}}
									</For>
								</div>
							</div>
						</section>

						{/* Band 3: Remote Access & PWA (P2P) */}
						<section
							class='jk-pwa-band jk-pwa-remote'
							aria-labelledby='pwa-remote-heading'
							data-testid='pwa-remote-band'
						>
							<div class='jk-pwa-band-header'>
								<h2 id='pwa-remote-heading' class='jk-section-label'>
									Remote Access &amp; PWA
								</h2>
								<span class='jk-pwa-band-hint jk-mono'>WebRTC P2P</span>
							</div>

							<div class='jk-pwa-remote-intro'>
								<div class='jk-pwa-remote-copy-col'>
									<h3 class='jk-pwa-feature-headline'>
										Install jokateko.dev as a standalone app and connect
										directly to your local daemon
									</h3>
									<p class='jk-pwa-feature-summary'>
										Install this site as a Progressive Web App (PWA) on desktop
										or mobile to connect directly to your running{' '}
										<code class='jk-mono'>jokateko serve</code> daemon over
										encrypted WebRTC P2P. Paste the Auth Code from{' '}
										<code class='jk-mono'>jokateko</code> (or scan the QR code)
										and click Connect — your Markdown repository stays on your
										machine with zero cloud storage.
									</p>
								</div>

								<button
									type='button'
									onClick={() => setPairModalOpen(true)}
									class='jk-btn jk-pwa-primary-cta jk-shrink-0'
									data-variant='primary'
									data-testid='pwa-open-pair-section-btn'
								>
									<Plug class='jk-icon-sm' aria-hidden='true' />
									<span>Remote Connect</span>
								</button>
							</div>

							<div class='jk-pwa-cell-grid'>
								<div class='jk-pwa-cell-card'>
									<strong>Host-cached auth &amp; DTLS handshake</strong>
									<span>
										Pair with a 43-character host-cached code with local-only
										rotation and a DTLS-bound mutual handshake.
									</span>
								</div>
								<div class='jk-pwa-cell-card'>
									<strong>Read-only Range media streaming</strong>
									<span>
										Stream local decision images and HTTP Range video directly
										from your daemon over encrypted DataChannels.
									</span>
								</div>
								<div class='jk-pwa-cell-card'>
									<strong>Web Push for waiting Decisions</strong>
									<span>
										Receive optional Web Push alerts when an AI agent waits for
										your decision on desktop or mobile.
									</span>
								</div>
								<div class='jk-pwa-cell-card'>
									<strong>Prompted PWA updates</strong>
									<span>
										Run from your home screen with offline shell caching and
										automatic update prompts when a new version ships.
									</span>
								</div>
							</div>

							<Show when={!pairModalOpen() && props.error}>
								{(msg) => (
									<div
										class='jk-grid-alert jk-pwa-inline-alert'
										role='alert'
										data-testid='pwa-connect-error'
									>
										<span>{msg()}</span>
									</div>
								)}
							</Show>

							<Show when={props.savedWorkspaces.length > 0}>
								<div
									class='jk-pwa-quick-saved'
									data-testid='pwa-quick-saved-workspaces'
								>
									<div class='jk-pwa-subbar'>
										<h3 class='jk-section-label'>Saved Workspaces</h3>
									</div>
									<ul class='jk-pwa-saved-list jk-pwa-quick-saved-list'>
										<For each={props.savedWorkspaces} keyed={(ws) => ws.id}>
											{(ws) => (
												<li
													class='jk-pwa-saved-row'
													data-testid={`pwa-quick-saved-workspace-${ws().id}`}
												>
													<button
														type='button'
														onClick={() => props.onConnectSaved(ws())}
														disabled={props.connecting}
														class='jk-pwa-saved-connect jk-glass-cell'
														data-testid='pwa-quick-saved-connect-btn'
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
														data-testid='pwa-quick-saved-remove-btn'
													>
														<Trash2 class='jk-icon-xs' aria-hidden='true' />
													</button>
												</li>
											)}
										</For>
									</ul>
								</div>
							</Show>
						</section>

						{/* Band 4: Footer */}
						<footer class='jk-pwa-band jk-pwa-footer' data-testid='pwa-footer'>
							<span class='jk-pwa-footer-note'>Jokateko · MIT License</span>
							<nav class='jk-pwa-footer-links' aria-label='Footer'>
								<a
									href='/jokateko/'
									class='jk-btn jk-glass-cell jk-pwa-footer-link'
									data-variant='cell'
									data-testid='pwa-footer-demo-link'
								>
									<span>Live Demo</span>
									<ExternalLink class='jk-icon-xs' aria-hidden='true' />
								</a>
								<a
									href={GITHUB_URL}
									target='_blank'
									rel='noopener noreferrer'
									class='jk-btn jk-glass-cell jk-pwa-footer-link'
									data-variant='cell'
									data-testid='pwa-footer-github'
								>
									<span>GitHub</span>
									<ExternalLink class='jk-icon-xs' aria-hidden='true' />
								</a>
							</nav>
						</footer>
					</div>
				</main>
			</div>

			<PairModal
				open={pairModalOpen()}
				onClose={() => setPairModalOpen(false)}
				initialPair={props.initialPair}
				savedWorkspaces={props.savedWorkspaces}
				connecting={props.connecting}
				error={props.error}
				onConnect={props.onConnect}
				onConnectSaved={props.onConnectSaved}
				onRemoveSaved={props.onRemoveSaved}
				onDismissPairBanner={props.onDismissPairBanner}
			/>
		</div>
	)
}
