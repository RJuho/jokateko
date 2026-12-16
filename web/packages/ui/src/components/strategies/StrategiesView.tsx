import { Check, Link } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { navigateTo } from '../../router'
import {
	activeStrategyId,
	configuredTiers,
	decisionsLinkedTo,
	filters,
	setActiveStrategyId,
	strategies,
} from '../../state/store'
import { isDarkTheme } from '../../state/theme'
import { CopyButton, CopyIdButton } from '../../ui/CopyButton'
import { MarkdownContent } from '../../ui/MarkdownContent'
import { t, tf } from '../../utils/i18n'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { TagBadge } from '../common/Badge'
import { DecisionStatusBadge } from '../decisions/DecisionStatusBadge'

export function StrategiesView() {
	const [selectedTier, setSelectedTier] = createSignal<string | number>(0)
	const [selectedTag, setSelectedTag] = createSignal<string | null>(null)
	const [openedStrategyIds, setOpenedStrategyIds] = createSignal<Set<string>>(
		new Set(),
	)

	const searchQuery = createMemo(() => normalizeQuery(filters().searchQuery))

	// If initial or current URL anchor has a strategy, ensure it is open and scroll into it
	createEffect(
		() => [activeStrategyId(), strategies()] as const,
		([activeId, allStrategies]) => {
			if (!activeId || allStrategies.length === 0) {
				return
			}

			const target = allStrategies.find((s) => s.id === activeId)
			if (!target) {
				return
			}

			setSelectedTier((prev) =>
				prev !== 0 && String(target.tier) !== String(prev) ? 0 : prev,
			)
			setOpenedStrategyIds((prev) =>
				prev.has(activeId) ? prev : new Set([...prev, activeId]),
			)

			if (typeof document !== 'undefined') {
				let cancelled = false
				let attempts = 0
				let timer: ReturnType<typeof setTimeout> | null = null
				const maxAttempts = 15
				const tryScroll = () => {
					if (cancelled) return
					const el = document.getElementById(`strategy-card-${activeId}`)
					if (el) {
						el.scrollIntoView({ behavior: 'smooth', block: 'center' })
					} else if (attempts < maxAttempts) {
						attempts++
						timer = setTimeout(tryScroll, 60)
					}
				}
				const raf = requestAnimationFrame(() => {
					if (!cancelled) {
						timer = setTimeout(tryScroll, 60)
					}
				})
				return () => {
					cancelled = true
					cancelAnimationFrame(raf)
					if (timer !== null) clearTimeout(timer)
				}
			}
		},
	)

	// Close non-URL opened strategies when search or tag filter changes
	let lastSearchQuery = ''
	let lastSelectedTag: string | null = null
	createEffect(
		() => [searchQuery(), selectedTag(), activeStrategyId()] as const,
		([q, tag, activeId]) => {
			if (q === lastSearchQuery && tag === lastSelectedTag) return
			lastSearchQuery = q
			lastSelectedTag = tag
			if (q !== '' || tag !== null) {
				setOpenedStrategyIds(new Set(activeId ? [activeId] : []))
			}
		},
	)

	const visibleStrategies = createMemo(() => {
		const tier = selectedTier()
		const tag = selectedTag()
		const q = searchQuery()
		return strategies().filter((s) => {
			if (tier !== 0 && String(s.tier) !== String(tier)) {
				return false
			}
			if (tag !== null && !s.tags?.includes(tag)) {
				return false
			}
			return matchesQuery(s, q)
		})
	})

	const tiers = createMemo<
		Array<{
			id: string | number
			label: string
			title: string
			summary: string
			color?: string
		}>
	>(() => [
		{
			id: 0,
			label: t('all_tiers'),
			title: 'Complete architecture rules',
			summary:
				'View all strategy guidelines across every progressive disclosure tier',
		},
		...configuredTiers().map((tr) => ({
			id: tr.id,
			label: tr.name,
			title: tr.title,
			summary: tr.summary,
			color: tr.color,
		})),
	])

	function handleSelectTier(tierId: string | number) {
		setSelectedTier(tierId)
		const activeId = activeStrategyId()
		if (activeId && tierId !== 0) {
			const target = strategies().find((s) => s.id === activeId)
			if (target && String(target.tier) !== String(tierId)) {
				setActiveStrategyId(null)
				navigateTo('strategies', true)
			}
		}
	}

	function handleCardClick(id: string) {
		const isCurrentlyActive = activeStrategyId() === id
		const isCurrentlyOpened = openedStrategyIds().has(id) || isCurrentlyActive

		if (isCurrentlyOpened) {
			setOpenedStrategyIds((prev) => {
				const next = new Set(prev)
				next.delete(id)
				return next
			})
			if (isCurrentlyActive) {
				setActiveStrategyId(null)
				navigateTo('strategies', true)
			}
		} else {
			setOpenedStrategyIds((prev) => new Set([...prev, id]))
			navigateTo(`strategy/${id}`)
		}
	}

	function toggleTagFilter(tag: string) {
		setSelectedTag((prev) => (prev === tag ? null : tag))
	}

	return (
		<main class='jk-docs-page'>
			<div class='jk-docs-frame'>
				<div class='jk-docs-header'>
					<h1 class='jk-docs-title'>{t('architectural_strategies')}</h1>
					<p class='jk-docs-subtitle'>{t('strategies_subtitle')}</p>
				</div>

				{/* Flush Tier Selector Strip with Apple Liquid Glass */}
				<div class='jk-tier-strip no-scrollbar'>
					<For each={tiers()} keyed={(tr) => String(tr.id)}>
						{(tr) => (
							<button
								type='button'
								onClick={() => handleSelectTier(tr().id)}
								class='jk-tier-btn jk-glass-cell'
								data-glass-color={tr().color || undefined}
								style={tr().color ? { '--glass-color': tr().color } : undefined}
								title={tr().summary || tr().title}
								aria-pressed={
									String(selectedTier()) === String(tr().id) ? 'true' : 'false'
								}
								aria-label={tf('arial_filter_strategies_by', {
									tier: tr().label,
								})}
							>
								<Show when={tr().color}>
									{(color) => (
										<span
											class='jk-priority-swatch'
											style={{ 'background-color': color() }}
											aria-hidden='true'
										/>
									)}
								</Show>
								<span>{tr().label}</span>
								<span class='jk-tier-subtitle'>({tr().title})</span>
							</button>
						)}
					</For>
				</div>

				{/* Unified Swiss Grid Strategies List */}
				<div class='jk-strategies-list'>
					<For
						each={visibleStrategies()}
						keyed={(s) => s.id}
						fallback={
							<div class='jk-docs-frame-empty'>{t('no_strategies_found')}</div>
						}
					>
						{(s) => {
							const isOpened = createMemo(
								() =>
									openedStrategyIds().has(s().id)
									|| activeStrategyId() === s().id,
							)
							const tierCfg = createMemo(() =>
								configuredTiers().find(
									(tr) => String(tr.id) === String(s().tier),
								),
							)
							const tierLabel = () => tierCfg()?.name || `Tier ${s().tier}`
							const tierColor = () => tierCfg()?.color
							const hasBody = () =>
								Boolean(s().body_html)
								|| Boolean(s().body && s().body.trim() !== '')
							const linkedDecisions = createMemo(() =>
								decisionsLinkedTo('strategy', s().id),
							)

							return (
								<div
									id={`strategy-card-${s().id}`}
									class='jk-strategy-card'
									data-open={isOpened() ? 'true' : undefined}
									data-testid={`strategy-card-${s().id}`}
								>
									{/* Row 1: Top Metadata Hairline Bar */}
									<div class='jk-strategy-card-head'>
										<span
											class='jk-strategy-tier-cell'
											title={
												tierCfg()
													? `${tierCfg()?.name}: ${tierCfg()?.title}`
													: undefined
											}
											data-testid='strategy-tier-badge'
										>
											<span
												class='jk-priority-swatch'
												style={{
													'background-color': tierColor() || 'var(--accent)',
												}}
												aria-hidden='true'
											/>
											<span>{tierLabel()}</span>
										</span>

										<div class='jk-strategy-card-controls'>
											<CopyIdButton
												value={s().id}
												copiedText={t('id_copied')}
												title={t('arial_click_to_copy_id')}
												copiedTitle={t('arial_id_copied')}
												ariaLabel={tf('arial_copy_strategy_id', { id: s().id })}
												className='jk-strategy-copy-id'
												stopPropagation
											/>

											<CopyButton
												text={() =>
													typeof window !== 'undefined'
														? `${window.location.origin}${window.location.pathname}#strategy/${s().id}`
														: ''
												}
												className='jk-doc-link-btn jk-glass-cell'
												title={t('arial_copy_strategy_link_title')}
												copiedTitle={t('arial_link_copied')}
												ariaLabel={tf('arial_copy_strategy_link', {
													id: s().id,
												})}
												stopPropagation
												label={<Link class='jk-icon-sm' aria-hidden='true' />}
												copiedLabel={
													<Check
														class='jk-icon-sm'
														style={{ color: 'var(--status-success)' }}
														aria-hidden='true'
													/>
												}
											/>
										</div>
									</div>

									{/* Row 2: Stretched-link Clickable Title & Summary */}
									<div class='jk-doc-stretch-area jk-strategy-main'>
										<button
											type='button'
											onClick={() => handleCardClick(s().id)}
											class='jk-doc-stretch-btn'
											aria-expanded={isOpened() ? 'true' : 'false'}
											aria-label={tf('arial_strategy', { title: s().title })}
										>
											<h2 class='jk-doc-card-title'>{s().title}</h2>
										</button>

										<Show when={s().summary}>
											{(summary) => <p class='jk-doc-summary'>{summary()}</p>}
										</Show>
									</div>

									{/* Row 3: Flush Lowercase Tags Strip */}
									<Show when={s().tags && s().tags.length > 0}>
										<div class='jk-strategy-tags no-scrollbar'>
											<For each={s().tags}>
												{(tag) => (
													<TagBadge
														tag={tag}
														variant='cell'
														selected={selectedTag() === tag}
														onClick={() => toggleTagFilter(tag)}
														className='jk-doc-tag-cell'
													/>
												)}
											</For>
										</div>
									</Show>

									{/* Row 4: Linked Decisions Chips */}
									<Show when={linkedDecisions().length > 0}>
										<div
											class='jk-entity-decisions-bar'
											data-testid={`strategy-linked-decisions-${s().id}`}
										>
											<span class='jk-section-label jk-entity-decisions-label'>
												{t('decision_linked_decisions')}
											</span>
											<div class='jk-decision-link-chips'>
												<For each={linkedDecisions()} keyed={(d) => d.id}>
													{(dec) => (
														<button
															type='button'
															class='jk-decision-link-chip jk-glass-cell'
															onClick={() => navigateTo(`decision/${dec().id}`)}
															title={tf('arial_open_decision', {
																title: dec().title,
															})}
															data-testid={`strategy-linked-decision-${s().id}-${dec().id}`}
														>
															<DecisionStatusBadge status={dec().status} />
															<span class='jk-truncate'>{dec().title}</span>
														</button>
													)}
												</For>
											</div>
										</div>
									</Show>

									{/* Row 5: Expandable Prose Body */}
									<Show when={isOpened() && hasBody()}>
										<div class='jk-strategy-card-body'>
											<MarkdownContent
												html={s().body_html}
												fallbackText={s().body}
												isDark={isDarkTheme()}
											/>
										</div>
									</Show>
								</div>
							)
						}}
					</For>
				</div>
			</div>
		</main>
	)
}
