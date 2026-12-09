import { Check, Link } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useMermaidDiagrams } from '../../hooks/useMermaidDiagrams'
import { navigateTo } from '../../router'
import {
	activeStrategyId,
	configuredTiers,
	filters,
	strategies,
} from '../../state/store'
import { copyToClipboard } from '../../utils/clipboard'
import { t, tf } from '../../utils/i18n'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { TagBadge } from '../common/Badge'

export function StrategiesView() {
	const allStrategies = strategies.value
	const tierList = configuredTiers.value
	const [selectedTier, setSelectedTier] = useState<string | number>(0)
	const [selectedTag, setSelectedTag] = useState<string | null>(null)
	const [openedStrategyIds, setOpenedStrategyIds] = useState<Set<string>>(
		new Set(),
	)
	const [copiedId, setCopiedId] = useState<string | null>(null)
	const [copiedLink, setCopiedLink] = useState<string | null>(null)

	const listRef = useRef<HTMLDivElement>(null)

	const searchQuery = normalizeQuery(filters.value.searchQuery)

	// Render Mermaid diagrams in open strategy bodies and update on theme change
	useMermaidDiagrams(listRef, [
		openedStrategyIds,
		activeStrategyId.value,
		allStrategies,
	])

	// If initial or current URL anchor has a strategy, ensure it is open and scroll into it
	useEffect(() => {
		const activeId = activeStrategyId.value
		if (!activeId || allStrategies.length === 0) {
			return
		}

		const target = allStrategies.find((s) => s.id === activeId)
		if (!target) {
			return
		}

		if (selectedTier !== 0 && String(target.tier) !== String(selectedTier)) {
			setSelectedTier(0)
		}

		setOpenedStrategyIds((prev) => new Set([...prev, activeId]))

		if (typeof document !== 'undefined') {
			let attempts = 0
			const maxAttempts = 15
			const tryScroll = () => {
				const el = document.getElementById(`strategy-card-${activeId}`)
				if (el) {
					el.scrollIntoView({ behavior: 'smooth', block: 'center' })
				} else if (attempts < maxAttempts) {
					attempts++
					setTimeout(tryScroll, 60)
				}
			}
			requestAnimationFrame(() => {
				setTimeout(tryScroll, 60)
			})
		}
	}, [activeStrategyId.value, allStrategies.length])

	// Close non-URL opened strategies when search or tag filter changes
	useEffect(() => {
		if (searchQuery !== '' || selectedTag !== null) {
			setOpenedStrategyIds(
				new Set(activeStrategyId.value ? [activeStrategyId.value] : []),
			)
		}
	}, [searchQuery, selectedTag])

	const visibleStrategies = allStrategies.filter((s) => {
		if (selectedTier !== 0 && String(s.tier) !== String(selectedTier)) {
			return false
		}
		if (selectedTag !== null && !s.tags?.includes(selectedTag)) {
			return false
		}
		return matchesQuery(s, searchQuery)
	})

	const tiers: Array<{
		id: string | number
		label: string
		title: string
		summary: string
		color?: string
	}> = [
		{
			id: 0,
			label: t('all_tiers'),
			title: 'Complete architecture rules',
			summary:
				'View all strategy guidelines across every progressive disclosure tier',
		},
		...tierList.map((tr) => ({
			id: tr.id,
			label: tr.name,
			title: tr.title,
			summary: tr.summary,
			color: tr.color,
		})),
	]

	function handleSelectTier(tierId: string | number) {
		setSelectedTier(tierId)
		const activeId = activeStrategyId.value
		if (activeId && tierId !== 0) {
			const target = allStrategies.find((s) => s.id === activeId)
			if (target && String(target.tier) !== String(tierId)) {
				activeStrategyId.value = null
				navigateTo('strategies', true)
			}
		}
	}

	function handleCardClick(id: string) {
		const isCurrentlyActive = activeStrategyId.value === id
		const isCurrentlyOpened = openedStrategyIds.has(id) || isCurrentlyActive

		if (isCurrentlyOpened) {
			setOpenedStrategyIds((prev) => {
				const next = new Set(prev)
				next.delete(id)
				return next
			})
			if (isCurrentlyActive) {
				activeStrategyId.value = null
				navigateTo('strategies', true)
			}
		} else {
			setOpenedStrategyIds((prev) => new Set([...prev, id]))
			navigateTo(`strategy/${id}`)
		}
	}

	async function handleCopyId(e: MouseEvent, id: string) {
		e.stopPropagation()
		if (await copyToClipboard(id)) {
			setCopiedId(id)
			setTimeout(() => setCopiedId(null), 1500)
		}
	}

	async function handleCopyLink(e: MouseEvent, id: string) {
		e.stopPropagation()
		if (typeof window !== 'undefined') {
			const url = `${window.location.origin}${window.location.pathname}#strategy/${id}`
			if (await copyToClipboard(url)) {
				setCopiedLink(id)
				setTimeout(() => setCopiedLink(null), 1500)
			}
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
					{tiers.map((tr) => {
						const isSelected = String(selectedTier) === String(tr.id)
						const color = tr.color

						return (
							<button
								key={tr.id}
								type='button'
								onClick={() => handleSelectTier(tr.id)}
								class='jk-tier-btn jk-glass-cell'
								data-glass-color={color || undefined}
								style={
									color
										? ({ '--glass-color': color } as Record<string, string>)
										: undefined
								}
								title={tr.summary || tr.title}
								aria-pressed={isSelected}
								aria-label={tf('arial_filter_strategies_by', {
									tier: tr.label,
								})}
							>
								{color && (
									<span
										class='jk-priority-swatch'
										style={{ backgroundColor: color }}
										aria-hidden='true'
									/>
								)}
								<span>{tr.label}</span>
								<span class='jk-tier-subtitle'>({tr.title})</span>
							</button>
						)
					})}
				</div>

				{/* Unified Swiss Grid Strategies List */}
				<div ref={listRef} class='jk-strategies-list'>
					{visibleStrategies.map((s) => {
						const isOpened =
							openedStrategyIds.has(s.id) || activeStrategyId.value === s.id
						const tierCfg = tierList.find(
							(tr) => String(tr.id) === String(s.tier),
						)
						const tierLabel = tierCfg?.name || `Tier ${s.tier}`
						const tierColor = tierCfg?.color

						return (
							<div
								key={s.id}
								id={`strategy-card-${s.id}`}
								class='jk-strategy-card'
								data-open={isOpened ? 'true' : undefined}
								data-testid={`strategy-card-${s.id}`}
							>
								{/* Row 1: Top Metadata Hairline Bar */}
								<div class='jk-strategy-card-head'>
									<span
										class='jk-strategy-tier-cell'
										title={
											tierCfg ? `${tierCfg.name}: ${tierCfg.title}` : undefined
										}
										data-testid='strategy-tier-badge'
									>
										<span
											class='jk-priority-swatch'
											style={{
												backgroundColor: tierColor || 'var(--accent)',
											}}
											aria-hidden='true'
										/>
										<span>{tierLabel}</span>
									</span>

									<div class='jk-strategy-card-controls'>
										<button
											type='button'
											onClick={(e) => handleCopyId(e, s.id)}
											class='jk-copy-id jk-strategy-copy-id'
											title={
												copiedId === s.id
													? t('arial_id_copied')
													: t('arial_click_to_copy_id')
											}
											aria-label={tf('arial_copy_strategy_id', { id: s.id })}
										>
											<span class='jk-copy-stack'>
												<span class='jk-copy-stack-ghost' aria-hidden='true'>
													{s.id}
												</span>
												<span
													class={
														copiedId === s.id ? 'jk-copy-stack-copied' : ''
													}
												>
													{copiedId === s.id ? t('id_copied') : s.id}
												</span>
											</span>
										</button>

										<button
											type='button'
											onClick={(e) => handleCopyLink(e, s.id)}
											class='jk-doc-link-btn jk-glass-cell'
											title={
												copiedLink === s.id
													? t('arial_link_copied')
													: t('arial_copy_strategy_link_title')
											}
											aria-label={tf('arial_copy_strategy_link', { id: s.id })}
										>
											{copiedLink === s.id ? (
												<Check
													class='jk-icon-sm'
													style={{ color: 'var(--status-success)' }}
													aria-hidden='true'
												/>
											) : (
												<Link class='jk-icon-sm' aria-hidden='true' />
											)}
										</button>
									</div>
								</div>

								{/* Row 2: Stretched-link Clickable Title & Summary */}
								<div class='jk-doc-stretch-area jk-strategy-main'>
									<button
										type='button'
										onClick={() => handleCardClick(s.id)}
										class='jk-doc-stretch-btn'
										aria-expanded={isOpened}
										aria-label={tf('arial_strategy', { title: s.title })}
									>
										<h2 class='jk-doc-card-title'>{s.title}</h2>
									</button>

									{s.summary && <p class='jk-doc-summary'>{s.summary}</p>}
								</div>

								{/* Row 3: Flush Lowercase Tags Strip */}
								{s.tags && s.tags.length > 0 && (
									<div class='jk-strategy-tags no-scrollbar'>
										{s.tags.map((tag) => (
											<TagBadge
												key={tag}
												tag={tag}
												variant='cell'
												selected={selectedTag === tag}
												onClick={() => toggleTagFilter(tag)}
												className='jk-doc-tag-cell'
											/>
										))}
									</div>
								)}

								{/* Row 4: Expandable Prose Body */}
								{isOpened
									&& (s.body_html || (s.body && s.body.trim() !== '')) && (
										<div class='jk-strategy-card-body'>
											{s.body_html ? (
												<div
													class='prose prose-sm'
													dangerouslySetInnerHTML={{ __html: s.body_html }}
												/>
											) : (
												<div class='prose prose-sm'>
													<p style={{ whiteSpace: 'pre-wrap' }}>{s.body}</p>
												</div>
											)}
										</div>
									)}
							</div>
						)
					})}

					{visibleStrategies.length === 0 && (
						<div class='jk-docs-frame-empty'>{t('no_strategies_found')}</div>
					)}
				</div>
			</div>
		</main>
	)
}
