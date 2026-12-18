import { Info, Menu, QrCode, Search, X } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	onSettled,
	Show,
} from 'solid-js'
import * as v from 'valibot'
import { navigateTo } from '../../router'
import type {
	Decision,
	GlossaryTerm,
	Milestone,
	Strategy,
	Task,
} from '../../schemas/models'
import { type LocalP2PStatus, LocalP2PStatusSchema } from '../../schemas/p2p'
import {
	activeTab,
	config,
	decisions,
	filters,
	glossary,
	milestones,
	mode,
	openAboutModal,
	pendingDecisionsCount,
	setSearchQuery,
	strategies,
	type Tab,
	tasks,
} from '../../state/store'
import { getTransport } from '../../transport'
import { t, tf } from '../../utils/i18n'
import {
	measureInputCaretX,
	setGlassSearchCaret,
} from '../../utils/reededGlass'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { LocalP2PModal } from '../modal/LocalP2PModal'
import { ModeIndicator } from './ModeIndicator'
import { ThemeToggle } from './ThemeToggle'

interface SearchResultItem {
	id: string
	type: 'task' | 'strategy' | 'glossary' | 'milestone' | 'decision'
	tab: Tab
	title: string
	snippet: string
	badge: string
}

function computeSearchResults(
	query: string,
	currentTab: Tab,
	allTasks: Task[],
	allStrategies: Strategy[],
	allGlossary: GlossaryTerm[],
	allMilestones: Milestone[],
	allDecisions: Decision[],
): {
	currentPageResults: SearchResultItem[]
	otherPagesResults: SearchResultItem[]
} {
	const q = normalizeQuery(query)
	if (!q) {
		return { currentPageResults: [], otherPagesResults: [] }
	}

	const taskResults: SearchResultItem[] = allTasks
		.filter((t) => matchesQuery(t, q))
		.map((t) => ({
			id: t.id,
			type: 'task',
			tab: 'board',
			title: t.title,
			snippet: t.summary || t.body || t.id,
			badge: 'Task',
		}))

	const strategyResults: SearchResultItem[] = allStrategies
		.filter((s) => matchesQuery(s, q))
		.map((s) => ({
			id: s.id,
			type: 'strategy',
			tab: 'strategies',
			title: s.title,
			snippet: s.summary || s.body || s.id,
			badge: `Tier ${s.tier}`,
		}))

	const glossaryResults: SearchResultItem[] = allGlossary
		.filter((g) => matchesQuery(g, q))
		.map((g) => ({
			id: g.id,
			type: 'glossary',
			tab: 'glossary',
			title: g.title,
			snippet: g.summary || g.body || g.id,
			badge: 'Term',
		}))

	// Milestones open on the board, filtered by the selected milestone
	const milestoneResults: SearchResultItem[] = allMilestones
		.filter((m) => matchesQuery(m, q))
		.map((m) => ({
			id: m.id,
			type: 'milestone',
			tab: 'board',
			title: m.title,
			snippet: m.summary || m.body || m.id,
			badge: m.status === 'closed' ? 'Closed' : 'Milestone',
		}))

	const decisionResults: SearchResultItem[] = allDecisions
		.filter((d) => matchesQuery(d, q))
		.map((d) => ({
			id: d.id,
			type: 'decision',
			tab: 'decisions',
			title: d.title,
			snippet: d.summary || d.question || d.id,
			badge: d.status,
		}))

	let currentPageAll: SearchResultItem[] = []
	let otherPagesAll: SearchResultItem[] = []

	if (currentTab === 'board') {
		currentPageAll = taskResults
		otherPagesAll = [
			...milestoneResults,
			...decisionResults,
			...strategyResults,
			...glossaryResults,
		]
	} else if (currentTab === 'calendar') {
		currentPageAll = [...taskResults, ...milestoneResults]
		otherPagesAll = [...decisionResults, ...strategyResults, ...glossaryResults]
	} else if (currentTab === 'strategies') {
		currentPageAll = strategyResults
		otherPagesAll = [
			...taskResults,
			...milestoneResults,
			...decisionResults,
			...glossaryResults,
		]
	} else if (currentTab === 'decisions') {
		currentPageAll = decisionResults
		otherPagesAll = [
			...taskResults,
			...milestoneResults,
			...strategyResults,
			...glossaryResults,
		]
	} else {
		currentPageAll = glossaryResults
		otherPagesAll = [
			...taskResults,
			...milestoneResults,
			...decisionResults,
			...strategyResults,
		]
	}

	return {
		currentPageResults: currentPageAll.slice(0, 2),
		otherPagesResults: otherPagesAll.slice(0, 2),
	}
}

export interface HeaderProps {
	extraActions?: JSX.Element
}

export function Header(props: HeaderProps) {
	const [isMobileMenuOpen, setIsMobileMenuOpen] = createSignal(false)
	const [isSearchDropdownOpen, setIsSearchDropdownOpen] = createSignal(false)
	const [localP2PStatus, setLocalP2PStatus] =
		createSignal<LocalP2PStatus | null>(null)
	const [isLocalP2PModalOpen, setIsLocalP2PModalOpen] = createSignal(false)

	// Probe local-only P2P status once when running against local HTTP daemon (never in p2p/static/client)
	createEffect(
		() => mode() === 'live',
		(isLive) => {
			if (!isLive || getTransport().mode !== 'live') {
				setLocalP2PStatus(null)
				setIsLocalP2PModalOpen(false)
				return
			}
			const controller = new AbortController()
			getTransport()
				.request('GET', '/api/local/p2p/status', undefined, controller.signal)
				.then((res) => {
					if (controller.signal.aborted || !res.ok) return
					const parsed = v.safeParse(LocalP2PStatusSchema, res.data)
					if (parsed.success && parsed.output.enabled) {
						setLocalP2PStatus(parsed.output)
					} else {
						setLocalP2PStatus(null)
					}
				})
				.catch(() => {
					// P2P local status unavailable or disabled
				})
			return () => controller.abort()
		},
	)

	let searchInputEl: HTMLInputElement | undefined
	let searchContainerEl: HTMLElement | undefined
	let searchGlassEl: HTMLLabelElement | undefined
	let mobileToggleEl: HTMLButtonElement | undefined
	let isSearchHovered = false
	let isSearchFocused = false

	const isMac =
		typeof navigator !== 'undefined'
		&& /Mac|iPhone|iPod|iPad/i.test(navigator.userAgent)

	const projectName = () => config().project?.name || 'Jokateko'

	const navTabs = createMemo<{ id: Tab; label: string; testId: string }[]>(
		() => [
			{ id: 'board', label: t('board'), testId: 'nav-tab-board' },
			{ id: 'calendar', label: t('calendar'), testId: 'nav-tab-calendar' },
			{ id: 'decisions', label: t('decisions'), testId: 'nav-decisions' },
			{
				id: 'strategies',
				label: t('strategies'),
				testId: 'nav-tab-strategies',
			},
			{ id: 'glossary', label: t('glossary'), testId: 'nav-tab-glossary' },
		],
	)

	const searchResults = createMemo(() =>
		computeSearchResults(
			filters().searchQuery,
			activeTab(),
			tasks(),
			strategies(),
			glossary(),
			milestones(),
			decisions(),
		),
	)

	const hasAnyResults = createMemo(
		() =>
			searchResults().currentPageResults.length > 0
			|| searchResults().otherPagesResults.length > 0,
	)

	function syncSearchCaretGlass() {
		const container = searchGlassEl
		const input = searchInputEl
		if (!container || !input) return
		if (isSearchHovered) return
		setGlassSearchCaret(container, measureInputCaretX(input, container))
	}

	function handleSearchPointerEnter(e: PointerEvent) {
		if (e.pointerType === 'touch') return
		isSearchHovered = true
		setGlassSearchCaret(searchGlassEl ?? null, null)
	}

	function handleSearchPointerLeave() {
		isSearchHovered = false
		if (isSearchFocused) {
			syncSearchCaretGlass()
		} else {
			setGlassSearchCaret(searchGlassEl ?? null, null)
		}
	}

	// Global shortcut for CMD/CTRL + K and click outside listener
	onSettled(() => {
		function handleGlobalKeyDown(e: KeyboardEvent) {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
				e.preventDefault()
				searchInputEl?.focus()
				searchInputEl?.select()
				if (filters().searchQuery.trim().length > 0) {
					setIsSearchDropdownOpen(true)
				}
			}
		}

		function handleClickOutside(e: MouseEvent) {
			if (searchContainerEl && !searchContainerEl.contains(e.target as Node)) {
				setIsSearchDropdownOpen(false)
			}
		}

		window.addEventListener('keydown', handleGlobalKeyDown)
		document.addEventListener('mousedown', handleClickOutside)
		return () => {
			window.removeEventListener('keydown', handleGlobalKeyDown)
			document.removeEventListener('mousedown', handleClickOutside)
		}
	})

	// Dismiss mobile drawer on Escape and return focus to hamburger button
	createEffect(
		() => isMobileMenuOpen(),
		(open) => {
			if (!open) return
			function handleEscape(e: KeyboardEvent) {
				if (e.key === 'Escape') {
					setIsMobileMenuOpen(false)
					mobileToggleEl?.focus()
				}
			}
			window.addEventListener('keydown', handleEscape)
			return () => window.removeEventListener('keydown', handleEscape)
		},
	)

	function handleTabClick(tabId: Tab) {
		navigateTo(tabId)
		setIsMobileMenuOpen(false)
		setIsSearchDropdownOpen(false)
	}

	function handleSearchInput(
		e: InputEvent & { currentTarget: HTMLInputElement },
	) {
		const val = e.currentTarget.value
		setSearchQuery(val)
		setIsSearchDropdownOpen(val.trim().length > 0)
		syncSearchCaretGlass()
	}

	function handleSearchKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation()
			setIsSearchDropdownOpen(false)
		}
	}

	function handleSelectResult(item: SearchResultItem) {
		if (item.type === 'task') {
			navigateTo(`task/${item.id}`)
		} else if (item.type === 'strategy') {
			navigateTo(`strategy/${item.id}`)
		} else if (item.type === 'glossary') {
			navigateTo(`glossary/${item.id}`)
		} else if (item.type === 'decision') {
			navigateTo(`decision/${item.id}`)
		} else if (item.type === 'milestone') {
			setSearchQuery('')
			if (searchInputEl) {
				searchInputEl.value = ''
				searchInputEl.blur()
			}
			navigateTo(`milestone/${item.id}`)
		}
		setIsSearchDropdownOpen(false)
	}

	return (
		<header class='jk-header'>
			<div class='jk-header-bar'>
				{/* 1. Desktop Brand Name cell */}
				<span class='jk-header-brand' data-testid='navbar-brand-name'>
					{projectName()}
				</span>

				{/* 2. Desktop Navigation Tabs */}
				<nav class='jk-header-nav' aria-label={t('arial_main_nav')}>
					<For each={navTabs()}>
						{(tab) => (
							<button
								type='button'
								onClick={() => handleTabClick(tab.id)}
								data-testid={tab.testId}
								class='jk-btn jk-glass-cell'
								data-variant='cell'
								aria-current={activeTab() === tab.id ? 'page' : undefined}
							>
								<span>{tab.label}</span>
								<Show
									when={tab.id === 'decisions' && pendingDecisionsCount() > 0}
								>
									<span
										class='jk-badge jk-nav-badge'
										data-variant='warning'
										data-size='xs'
										data-shape='pill'
										aria-hidden='true'
										data-testid='nav-decisions-badge'
									>
										{pendingDecisionsCount()}
									</span>
									<span class='jk-sr-only'>
										{tf('arial_pending_decisions_count', {
											count: pendingDecisionsCount(),
										})}
									</span>
								</Show>
							</button>
						)}
					</For>
				</nav>

				{/* 3. Search Cell (icon-to-cursor/caret Reeded Glass range) */}
				<search
					ref={(el) => {
						searchContainerEl = el
					}}
					class='jk-header-search'
					aria-label={t('arial_search')}
				>
					<label
						ref={(el) => {
							searchGlassEl = el
						}}
						class='jk-input-cell jk-glass-search'
						onPointerEnter={handleSearchPointerEnter}
						onPointerLeave={handleSearchPointerLeave}
						onPointerCancel={handleSearchPointerLeave}
					>
						<Search
							class='jk-icon-sm jk-subtle'
							strokeWidth={2.25}
							aria-hidden='true'
						/>
						<input
							ref={(el) => {
								searchInputEl = el
							}}
							id='global-search'
							name='q'
							type='search'
							placeholder={t('search')}
							value={filters().searchQuery}
							onInput={handleSearchInput}
							onKeyDown={handleSearchKeyDown}
							onKeyUp={syncSearchCaretGlass}
							onClick={syncSearchCaretGlass}
							onSelect={syncSearchCaretGlass}
							onFocus={() => {
								isSearchFocused = true
								syncSearchCaretGlass()
								if (filters().searchQuery.trim().length > 0) {
									setIsSearchDropdownOpen(true)
								}
							}}
							onBlur={() => {
								isSearchFocused = false
								setGlassSearchCaret(searchGlassEl ?? null, null)
							}}
							aria-label={t('arial_search_input')}
							data-testid='search-input'
						/>
						<span class='jk-search-kbd'>
							<kbd class='jk-kbd'>{isMac ? '⌘' : 'Ctrl'}</kbd>
							<kbd class='jk-kbd'>K</kbd>
						</span>
					</label>

					{/* Quick Search Results Popover */}
					<Show
						when={
							isSearchDropdownOpen() && filters().searchQuery.trim().length > 0
						}
					>
						<section
							class='jk-search-popover'
							data-testid='search-results-popover'
							aria-label={t('arial_search_results')}
							onKeyDown={(e) => {
								if (e.key === 'Escape') {
									e.stopPropagation()
									setIsSearchDropdownOpen(false)
									searchInputEl?.focus()
								}
							}}
						>
							<div class='jk-search-group'>
								<For
									each={searchResults().currentPageResults}
									fallback={
										<div class='jk-search-empty'>
											{t('no_matches_current_page')}
										</div>
									}
								>
									{(item) => (
										<button
											type='button'
											onClick={() => handleSelectResult(item)}
											class='jk-search-item'
										>
											<div class='jk-search-item-head'>
												<span class='jk-search-item-title'>{item.title}</span>
												<span
													class='jk-badge jk-shrink-0'
													data-size='xs'
													data-variant='ghost'
												>
													{item.badge}
												</span>
											</div>
											<Show when={item.snippet}>
												{(snippet) => (
													<p class='jk-search-item-snippet jk-clamp-1'>
														{snippet()}
													</p>
												)}
											</Show>
										</button>
									)}
								</For>
							</div>

							<div class='jk-search-group'>
								<For
									each={searchResults().otherPagesResults}
									fallback={
										<div class='jk-search-empty'>
											{t('no_matches_other_pages')}
										</div>
									}
								>
									{(item) => (
										<button
											type='button'
											onClick={() => handleSelectResult(item)}
											class='jk-search-item'
										>
											<div class='jk-search-item-head'>
												<span class='jk-search-item-title'>{item.title}</span>
												<span
													class='jk-badge jk-uppercase jk-shrink-0'
													data-size='xs'
													data-variant='outline'
												>
													{item.tab}
												</span>
											</div>
											<Show when={item.snippet}>
												{(snippet) => (
													<p class='jk-search-item-snippet jk-clamp-1'>
														{snippet()}
													</p>
												)}
											</Show>
										</button>
									)}
								</For>
							</div>

							<Show when={!hasAnyResults()}>
								<div class='jk-search-empty'>{t('no_matching_results')}</div>
							</Show>
						</section>
					</Show>
				</search>

				{/* 4. Extra Host Actions, Local P2P Trigger, Theme Toggle & About Action Cells */}
				<div class='jk-header-actions'>
					{props.extraActions}
					<Show when={localP2PStatus()?.enabled}>
						<button
							type='button'
							onClick={() => setIsLocalP2PModalOpen(true)}
							class='jk-btn jk-glass-cell jk-p2p-trigger'
							data-variant='cell'
							title={t('arial_p2p_trigger')}
							aria-label={t('arial_p2p_trigger')}
							data-testid='local-p2p-trigger'
						>
							<QrCode class='jk-icon-md' aria-hidden='true' />
							<span class='jk-p2p-trigger-label'>{t('p2p_remote_access')}</span>
						</button>
					</Show>
					<ThemeToggle testId='theme-controller-toggle' />
					<button
						type='button'
						onClick={() => openAboutModal('about')}
						class='jk-btn jk-theme-btn jk-glass-cell'
						data-variant='cell'
						title={t('arial_about_title')}
						aria-label={t('arial_about_dialog')}
						data-testid='about-modal-trigger'
					>
						<Info class='jk-icon-md' aria-hidden='true' />
					</button>
				</div>

				{/* 5. Mode / Build Info Cell */}
				<div class='jk-header-cell'>
					<ModeIndicator variant='header' />
				</div>

				{/* 6. Mobile Hamburger Menu Toggle Cell (< 768px) */}
				<div class='jk-header-mobile-toggle'>
					<button
						ref={(el) => {
							mobileToggleEl = el
						}}
						type='button'
						onClick={() => setIsMobileMenuOpen((prev) => !prev)}
						class='jk-btn jk-theme-btn jk-glass-cell'
						data-variant='cell'
						aria-label={
							isMobileMenuOpen() ? t('arial_close_menu') : t('arial_open_menu')
						}
						aria-expanded={isMobileMenuOpen() ? 'true' : 'false'}
						data-testid='mobile-menu-toggle'
					>
						<Show
							when={isMobileMenuOpen()}
							fallback={<Menu class='jk-icon-lg' aria-hidden='true' />}
						>
							<X class='jk-icon-lg' aria-hidden='true' />
						</Show>
					</button>
				</div>
			</div>

			{/* Mobile Dropdown Panel (< 768px) */}
			<Show when={isMobileMenuOpen()}>
				<section class='jk-mobile-drawer' aria-label={t('arial_mobile_menu')}>
					<div class='jk-mobile-drawer-row'>
						<strong data-testid='mobile-menu-brand-name'>
							{projectName()}
						</strong>
						<ThemeToggle />
					</div>

					<nav class='jk-mobile-nav' aria-label={t('arial_mobile_nav')}>
						<For each={navTabs()}>
							{(tab) => (
								<button
									type='button'
									onClick={() => {
										handleTabClick(tab.id)
										setIsMobileMenuOpen(false)
									}}
									data-testid={tab.testId}
									class='jk-btn jk-glass-cell'
									data-variant='cell'
									aria-current={activeTab() === tab.id ? 'page' : undefined}
								>
									<span>{tab.label}</span>
									<Show
										when={tab.id === 'decisions' && pendingDecisionsCount() > 0}
									>
										<span
											class='jk-badge jk-nav-badge'
											data-variant='warning'
											data-size='xs'
											data-shape='pill'
											aria-hidden='true'
											data-testid='nav-decisions-badge'
										>
											{pendingDecisionsCount()}
										</span>
										<span class='jk-sr-only'>
											{tf('arial_pending_decisions_count', {
												count: pendingDecisionsCount(),
											})}
										</span>
									</Show>
								</button>
							)}
						</For>
						<Show when={localP2PStatus()?.enabled}>
							<button
								type='button'
								onClick={() => {
									setIsMobileMenuOpen(false)
									setIsLocalP2PModalOpen(true)
								}}
								data-testid='mobile-local-p2p-trigger'
								class='jk-btn jk-glass-cell'
								data-variant='cell'
							>
								<QrCode class='jk-icon-md' aria-hidden='true' />
								<span>{t('p2p_remote_access')}</span>
							</button>
						</Show>
						<button
							type='button'
							onClick={() => {
								setIsMobileMenuOpen(false)
								openAboutModal('about')
							}}
							data-testid='mobile-about-modal-trigger'
							class='jk-btn jk-glass-cell'
							data-variant='cell'
						>
							<Info class='jk-icon-md' aria-hidden='true' />
							<span>About &amp; Licenses</span>
						</button>
					</nav>

					<div class='jk-mobile-drawer-row'>
						<ModeIndicator variant='menu' />
					</div>
				</section>
			</Show>

			<LocalP2PModal
				open={isLocalP2PModalOpen()}
				onClose={() => setIsLocalP2PModalOpen(false)}
				initialStatus={localP2PStatus()}
				onStatusUpdate={(next) => setLocalP2PStatus(next)}
			/>
		</header>
	)
}
