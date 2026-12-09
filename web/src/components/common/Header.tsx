import { Info, Menu, Search, X } from 'lucide-preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { navigateTo } from '../../router'
import type {
	GlossaryTerm,
	Milestone,
	Strategy,
	Task,
} from '../../schemas/models'
import {
	activeTab,
	config,
	filters,
	glossary,
	milestones,
	openAboutModal,
	setSearchQuery,
	strategies,
	type Tab,
	tasks,
} from '../../state/store'
import { t } from '../../utils/i18n'
import {
	measureInputCaretX,
	setGlassSearchCaret,
} from '../../utils/reededGlass'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { ModeIndicator } from './ModeIndicator'
import { ThemeToggle } from './ThemeToggle'

interface SearchResultItem {
	id: string
	type: 'task' | 'strategy' | 'glossary' | 'milestone'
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

	let currentPageAll: SearchResultItem[] = []
	let otherPagesAll: SearchResultItem[] = []

	if (currentTab === 'board') {
		currentPageAll = taskResults
		otherPagesAll = [
			...milestoneResults,
			...strategyResults,
			...glossaryResults,
		]
	} else if (currentTab === 'calendar') {
		currentPageAll = [...taskResults, ...milestoneResults]
		otherPagesAll = [...strategyResults, ...glossaryResults]
	} else if (currentTab === 'strategies') {
		currentPageAll = strategyResults
		otherPagesAll = [...taskResults, ...milestoneResults, ...glossaryResults]
	} else {
		currentPageAll = glossaryResults
		otherPagesAll = [...taskResults, ...milestoneResults, ...strategyResults]
	}

	return {
		currentPageResults: currentPageAll.slice(0, 2),
		otherPagesResults: otherPagesAll.slice(0, 2),
	}
}

export function Header() {
	const currentTab = activeTab.value
	const projectName = config.value.project?.name || 'Jokateko'
	const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
	const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false)

	const searchInputRef = useRef<HTMLInputElement>(null)
	const searchContainerRef = useRef<HTMLDivElement>(null)
	const searchGlassRef = useRef<HTMLLabelElement>(null)
	const mobileToggleRef = useRef<HTMLButtonElement>(null)
	const isSearchHoveredRef = useRef(false)
	const isSearchFocusedRef = useRef(false)

	const isMac =
		typeof navigator !== 'undefined'
		&& /Mac|iPhone|iPod|iPad/i.test(navigator.userAgent)

	const navTabs: { id: Tab; label: string; testId: string }[] = [
		{ id: 'board', label: t('board'), testId: 'nav-tab-board' },
		{ id: 'calendar', label: t('calendar'), testId: 'nav-tab-calendar' },
		{ id: 'strategies', label: t('strategies'), testId: 'nav-tab-strategies' },
		{ id: 'glossary', label: t('glossary'), testId: 'nav-tab-glossary' },
	]

	const { currentPageResults, otherPagesResults } = useMemo(() => {
		return computeSearchResults(
			filters.value.searchQuery,
			currentTab,
			tasks.value,
			strategies.value,
			glossary.value,
			milestones.value,
		)
	}, [
		filters.value.searchQuery,
		currentTab,
		tasks.value,
		strategies.value,
		glossary.value,
		milestones.value,
	])

	const hasAnyResults =
		currentPageResults.length > 0 || otherPagesResults.length > 0

	function syncSearchCaretGlass() {
		const container = searchGlassRef.current
		const input = searchInputRef.current
		if (!container || !input) return
		if (isSearchHoveredRef.current) return
		setGlassSearchCaret(container, measureInputCaretX(input, container))
	}

	function handleSearchPointerEnter(e: PointerEvent) {
		if (e.pointerType === 'touch') return
		isSearchHoveredRef.current = true
		setGlassSearchCaret(searchGlassRef.current, null)
	}

	function handleSearchPointerLeave() {
		isSearchHoveredRef.current = false
		if (isSearchFocusedRef.current) {
			syncSearchCaretGlass()
		} else {
			setGlassSearchCaret(searchGlassRef.current, null)
		}
	}

	// Global shortcut for CMD/CTRL + K and click outside listener
	useEffect(() => {
		function handleGlobalKeyDown(e: KeyboardEvent) {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
				e.preventDefault()
				searchInputRef.current?.focus()
				searchInputRef.current?.select()
				if (filters.value.searchQuery.trim().length > 0) {
					setIsSearchDropdownOpen(true)
				}
			}
		}

		function handleClickOutside(e: MouseEvent) {
			if (
				searchContainerRef.current
				&& !searchContainerRef.current.contains(e.target as Node)
			) {
				setIsSearchDropdownOpen(false)
			}
		}

		window.addEventListener('keydown', handleGlobalKeyDown)
		document.addEventListener('mousedown', handleClickOutside)
		return () => {
			window.removeEventListener('keydown', handleGlobalKeyDown)
			document.removeEventListener('mousedown', handleClickOutside)
		}
	}, [])

	// Dismiss mobile drawer on Escape and return focus to hamburger button
	useEffect(() => {
		if (!isMobileMenuOpen) return
		function handleEscape(e: KeyboardEvent) {
			if (e.key === 'Escape') {
				setIsMobileMenuOpen(false)
				mobileToggleRef.current?.focus()
			}
		}
		window.addEventListener('keydown', handleEscape)
		return () => window.removeEventListener('keydown', handleEscape)
	}, [isMobileMenuOpen])

	function handleTabClick(tabId: Tab) {
		navigateTo(tabId)
		setIsMobileMenuOpen(false)
		setIsSearchDropdownOpen(false)
	}

	function handleSearchInput(e: Event) {
		const val = (e.target as HTMLInputElement).value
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
		} else if (item.type === 'milestone') {
			setSearchQuery('')
			if (searchInputRef.current) {
				searchInputRef.current.value = ''
				searchInputRef.current.blur()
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
					{projectName}
				</span>

				{/* 2. Desktop Navigation Tabs */}
				<nav class='jk-header-nav' aria-label={t('arial_main_nav')}>
					{navTabs.map((tab) => {
						const isSelected = currentTab === tab.id
						return (
							<button
								key={tab.id}
								type='button'
								onClick={() => handleTabClick(tab.id)}
								data-testid={tab.testId}
								class='jk-btn jk-glass-cell'
								data-variant='cell'
								aria-current={isSelected ? 'page' : undefined}
							>
								{tab.label}
							</button>
						)
					})}
				</nav>

				{/* 3. Search Cell (icon-to-cursor/caret Reeded Glass range) */}
				<search
					ref={searchContainerRef}
					class='jk-header-search'
					aria-label={t('arial_search')}
				>
					<label
						ref={searchGlassRef}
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
							ref={searchInputRef}
							id='global-search'
							name='q'
							type='search'
							placeholder={t('search')}
							value={filters.value.searchQuery}
							onInput={handleSearchInput}
							onKeyDown={handleSearchKeyDown}
							onKeyUp={syncSearchCaretGlass}
							onClick={syncSearchCaretGlass}
							onSelect={syncSearchCaretGlass}
							onFocus={() => {
								isSearchFocusedRef.current = true
								syncSearchCaretGlass()
								if (filters.value.searchQuery.trim().length > 0) {
									setIsSearchDropdownOpen(true)
								}
							}}
							onBlur={() => {
								isSearchFocusedRef.current = false
								setGlassSearchCaret(searchGlassRef.current, null)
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
					{isSearchDropdownOpen
						&& filters.value.searchQuery.trim().length > 0 && (
							<section
								class='jk-search-popover'
								data-testid='search-results-popover'
								aria-label={t('arial_search_results')}
								onKeyDown={(e) => {
									if (e.key === 'Escape') {
										e.stopPropagation()
										setIsSearchDropdownOpen(false)
										searchInputRef.current?.focus()
									}
								}}
							>
								<div class='jk-search-group'>
									{currentPageResults.length > 0 ? (
										currentPageResults.map((item) => (
											<button
												key={`${item.type}-${item.id}`}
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
												{item.snippet && (
													<p class='jk-search-item-snippet jk-clamp-1'>
														{item.snippet}
													</p>
												)}
											</button>
										))
									) : (
										<div class='jk-search-empty'>
											{t('no_matches_current_page')}
										</div>
									)}
								</div>

								<div class='jk-search-group'>
									{otherPagesResults.length > 0 ? (
										otherPagesResults.map((item) => (
											<button
												key={`${item.type}-${item.id}`}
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
												{item.snippet && (
													<p class='jk-search-item-snippet jk-clamp-1'>
														{item.snippet}
													</p>
												)}
											</button>
										))
									) : (
										<div class='jk-search-empty'>
											{t('no_matches_other_pages')}
										</div>
									)}
								</div>

								{!hasAnyResults && (
									<div class='jk-search-empty'>{t('no_matching_results')}</div>
								)}
							</section>
						)}
				</search>

				{/* 4. Theme Toggle & About Action Cells */}
				<div class='jk-header-actions'>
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
						ref={mobileToggleRef}
						type='button'
						onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
						class='jk-btn jk-theme-btn jk-glass-cell'
						data-variant='cell'
						aria-label={
							isMobileMenuOpen ? t('arial_close_menu') : t('arial_open_menu')
						}
						aria-expanded={isMobileMenuOpen}
						data-testid='mobile-menu-toggle'
					>
						{isMobileMenuOpen ? (
							<X class='jk-icon-lg' aria-hidden='true' />
						) : (
							<Menu class='jk-icon-lg' aria-hidden='true' />
						)}
					</button>
				</div>
			</div>

			{/* Mobile Dropdown Panel (< 768px) */}
			{isMobileMenuOpen && (
				<section class='jk-mobile-drawer' aria-label={t('arial_mobile_menu')}>
					<div class='jk-mobile-drawer-row'>
						<strong data-testid='mobile-menu-brand-name'>{projectName}</strong>
						<ThemeToggle />
					</div>

					<nav class='jk-mobile-nav' aria-label={t('arial_mobile_nav')}>
						{navTabs.map((tab) => {
							const isSelected = currentTab === tab.id
							return (
								<button
									key={tab.id}
									type='button'
									onClick={() => {
										handleTabClick(tab.id)
										setIsMobileMenuOpen(false)
									}}
									data-testid={tab.testId}
									class='jk-btn jk-glass-cell'
									data-variant='cell'
									aria-current={isSelected ? 'page' : undefined}
								>
									{tab.label}
								</button>
							)
						})}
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
			)}
		</header>
	)
}
