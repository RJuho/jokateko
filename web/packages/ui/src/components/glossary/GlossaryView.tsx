import { Check, Link } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { navigateTo } from '../../router'
import {
	activeGlossaryId,
	decisionsLinkedTo,
	filters,
	glossary,
} from '../../state/store'
import { isDarkTheme } from '../../state/theme'
import { CopyButton, CopyIdButton } from '../../ui/CopyButton'
import { MarkdownContent } from '../../ui/MarkdownContent'
import { t, tf } from '../../utils/i18n'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { TagBadge } from '../common/Badge'
import { DecisionStatusBadge } from '../decisions/DecisionStatusBadge'

export function GlossaryView() {
	const [openedTermIds, setOpenedTermIds] = createSignal<Set<string>>(new Set())

	const searchQuery = createMemo(() => normalizeQuery(filters().searchQuery))

	// If initial or current URL anchor has a term, open its body and scroll into view
	createEffect(
		() => activeGlossaryId(),
		(activeId) => {
			if (!activeId) return

			setOpenedTermIds((prev) =>
				prev.has(activeId) ? prev : new Set([...prev, activeId]),
			)

			if (typeof document !== 'undefined') {
				let timer: ReturnType<typeof setTimeout> | null = null
				const raf = requestAnimationFrame(() => {
					timer = setTimeout(() => {
						const el = document.getElementById(`glossary-card-${activeId}`)
						el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
					}, 60)
				})
				return () => {
					cancelAnimationFrame(raf)
					if (timer !== null) clearTimeout(timer)
				}
			}
		},
	)

	// Term stays open until page is reloaded or search is used
	let lastSearchQuery = ''
	createEffect(
		() => [searchQuery(), activeGlossaryId()] as const,
		([q, activeId]) => {
			if (q === lastSearchQuery) return
			lastSearchQuery = q
			setOpenedTermIds(new Set(activeId ? [activeId] : []))
		},
	)

	const visibleTerms = createMemo(() => {
		const q = searchQuery()
		return glossary().filter((term) => matchesQuery(term, q))
	})

	function handleCardClick(id: string) {
		setOpenedTermIds((prev) => {
			const next = new Set(prev)
			if (next.has(id)) {
				next.delete(id)
			} else {
				next.add(id)
			}
			return next
		})
		navigateTo(`glossary/${id}`)
	}

	return (
		<main class='jk-docs-page'>
			<div class='jk-docs-frame'>
				<div class='jk-docs-header'>
					<h2 class='jk-docs-title'>{t('project_glossary')}</h2>
					<p class='jk-docs-subtitle'>{t('glossary_subtitle')}</p>
				</div>

				{/* Flush Gapless 1 -> 2 Column Swiss Grid */}
				<div class='jk-glossary-grid'>
					<For
						each={visibleTerms()}
						keyed={(term) => term.id}
						fallback={
							<div class='jk-docs-frame-empty jk-docs-empty-full'>
								{t('no_terms_found')}
							</div>
						}
					>
						{(term) => {
							const isOpened = createMemo(() => openedTermIds().has(term().id))
							const hasBody = createMemo(() => {
								const item = term()
								return (
									(Boolean(item.body_html) && item.body_html?.trim() !== '')
									|| (Boolean(item.body)
										&& item.body.trim() !== ''
										&& item.body !== item.summary)
								)
							})
							const linkedDecisions = createMemo(() =>
								decisionsLinkedTo('glossary', term().id),
							)

							return (
								<div
									id={`glossary-card-${term().id}`}
									class='jk-glossary-card'
									data-open={isOpened() ? 'true' : undefined}
									data-testid={`glossary-card-${term().id}`}
								>
									{/* Row 1: Top Hairline Bar (Left Copy-ID + Right Liquid Glass Copy-Link) */}
									<div class='jk-glossary-card-head'>
										<CopyIdButton
											value={term().id}
											copiedText={t('id_copied')}
											title={t('arial_click_to_copy_id')}
											copiedTitle={t('arial_id_copied')}
											ariaLabel={tf('arial_copy_term_id', { id: term().id })}
											className='jk-glossary-copy-id'
											stopPropagation
										/>

										<CopyButton
											text={() =>
												typeof window !== 'undefined'
													? `${window.location.origin}${window.location.pathname}#glossary/${term().id}`
													: ''
											}
											className='jk-doc-link-btn jk-glass-cell'
											title={t('arial_copy_term_link_title')}
											copiedTitle={t('arial_link_copied')}
											ariaLabel={tf('arial_copy_term_link', {
												title: term().title,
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

									{/* Row 2: Stretched-link Clickable Title & Summary */}
									<div class='jk-doc-stretch-area jk-glossary-main'>
										<button
											type='button'
											onClick={() => handleCardClick(term().id)}
											class='jk-doc-stretch-btn'
											aria-expanded={isOpened() ? 'true' : 'false'}
											aria-label={tf('arial_glossary_term', {
												title: term().title,
											})}
										>
											<h3 class='jk-doc-card-title'>{term().title}</h3>
										</button>

										<Show when={term().summary}>
											{(summary) => <p class='jk-doc-summary'>{summary()}</p>}
										</Show>
									</div>

									{/* Row 3: Expandable Prose Body */}
									<Show when={isOpened() && hasBody()}>
										<div class='jk-glossary-card-body'>
											<MarkdownContent
												html={term().body_html}
												fallbackText={term().body}
												isDark={isDarkTheme()}
											/>
										</div>
									</Show>

									{/* Row 4: Linked Decisions Chips */}
									<Show when={linkedDecisions().length > 0}>
										<div
											class='jk-entity-decisions-bar'
											data-testid={`glossary-linked-decisions-${term().id}`}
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
															data-testid={`glossary-linked-decision-${term().id}-${dec().id}`}
														>
															<DecisionStatusBadge status={dec().status} />
															<span class='jk-truncate'>{dec().title}</span>
														</button>
													)}
												</For>
											</div>
										</div>
									</Show>

									{/* Row 5: Flush Lowercase Tags Strip */}
									<Show when={term().tags && term().tags.length > 0}>
										<div class='jk-glossary-tags no-scrollbar'>
											<For each={term().tags}>
												{(tag) => (
													<TagBadge
														tag={tag}
														variant='cell'
														className='jk-doc-tag-cell'
													/>
												)}
											</For>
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
