import { Check, Link } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useMermaidDiagrams } from '../../hooks/useMermaidDiagrams'
import { navigateTo } from '../../router'
import { activeGlossaryId, filters, glossary } from '../../state/store'
import { copyToClipboard } from '../../utils/clipboard'
import { t, tf } from '../../utils/i18n'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { TagBadge } from '../common/Badge'

export function GlossaryView() {
	const allTerms = glossary.value
	const [openedTermIds, setOpenedTermIds] = useState<Set<string>>(new Set())
	const [copiedId, setCopiedId] = useState<string | null>(null)
	const [copiedLink, setCopiedLink] = useState<string | null>(null)

	const gridRef = useRef<HTMLDivElement>(null)

	const searchQuery = normalizeQuery(filters.value.searchQuery)

	// Render Mermaid diagrams in open glossary bodies and update on theme change
	useMermaidDiagrams(gridRef, [openedTermIds, activeGlossaryId.value, allTerms])

	// If initial or current URL anchor has a term, open its body and scroll into view
	useEffect(() => {
		const activeId = activeGlossaryId.value
		if (activeId) {
			setOpenedTermIds((prev) => new Set([...prev, activeId]))

			if (typeof document !== 'undefined') {
				requestAnimationFrame(() => {
					setTimeout(() => {
						const el = document.getElementById(`glossary-card-${activeId}`)
						el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
					}, 60)
				})
			}
		}
	}, [activeGlossaryId.value])

	// Term stays open until page is reloaded or search is used
	useEffect(() => {
		setOpenedTermIds(
			new Set(activeGlossaryId.value ? [activeGlossaryId.value] : []),
		)
	}, [searchQuery])

	const visibleTerms = allTerms.filter((term) =>
		matchesQuery(term, searchQuery),
	)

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
			const url = `${window.location.origin}${window.location.pathname}#glossary/${id}`
			if (await copyToClipboard(url)) {
				setCopiedLink(id)
				setTimeout(() => setCopiedLink(null), 1500)
			}
		}
	}

	return (
		<main class='jk-docs-page'>
			<div class='jk-docs-frame'>
				<div class='jk-docs-header'>
					<h2 class='jk-docs-title'>{t('project_glossary')}</h2>
					<p class='jk-docs-subtitle'>{t('glossary_subtitle')}</p>
				</div>

				{/* Flush Gapless 1 -> 2 Column Swiss Grid */}
				<div ref={gridRef} class='jk-glossary-grid'>
					{visibleTerms.map((term) => {
						const isOpened = openedTermIds.has(term.id)
						const hasBody =
							(Boolean(term.body_html) && term.body_html?.trim() !== '')
							|| (Boolean(term.body)
								&& term.body.trim() !== ''
								&& term.body !== term.summary)

						return (
							<div
								key={term.id}
								id={`glossary-card-${term.id}`}
								class='jk-glossary-card'
								data-open={isOpened ? 'true' : undefined}
								data-testid={`glossary-card-${term.id}`}
							>
								{/* Row 1: Top Hairline Bar (Left Copy-ID + Right Liquid Glass Copy-Link) */}
								<div class='jk-glossary-card-head'>
									<button
										type='button'
										onClick={(e) => handleCopyId(e, term.id)}
										class='jk-copy-id jk-glossary-copy-id'
										title={
											copiedId === term.id
												? t('arial_id_copied')
												: t('arial_click_to_copy_id')
										}
										aria-label={tf('arial_copy_term_id', { id: term.id })}
									>
										<span class='jk-copy-stack'>
											<span class='jk-copy-stack-ghost' aria-hidden='true'>
												{term.id}
											</span>
											<span
												class={
													copiedId === term.id ? 'jk-copy-stack-copied' : ''
												}
											>
												{copiedId === term.id ? t('id_copied') : term.id}
											</span>
										</span>
									</button>

									<button
										type='button'
										onClick={(e) => handleCopyLink(e, term.id)}
										class='jk-doc-link-btn jk-glass-cell'
										title={
											copiedLink === term.id
												? t('arial_link_copied')
												: t('arial_copy_term_link_title')
										}
										aria-label={tf('arial_copy_term_link', {
											title: term.title,
										})}
									>
										{copiedLink === term.id ? (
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

								{/* Row 2: Stretched-link Clickable Title & Summary */}
								<div class='jk-doc-stretch-area jk-glossary-main'>
									<button
										type='button'
										onClick={() => handleCardClick(term.id)}
										class='jk-doc-stretch-btn'
										aria-expanded={isOpened}
										aria-label={tf('arial_glossary_term', {
											title: term.title,
										})}
									>
										<h3 class='jk-doc-card-title'>{term.title}</h3>
									</button>

									{term.summary && <p class='jk-doc-summary'>{term.summary}</p>}
								</div>

								{/* Row 3: Expandable Prose Body */}
								{isOpened && hasBody && (
									<div class='jk-glossary-card-body'>
										{term.body_html ? (
											<div
												class='prose prose-sm'
												dangerouslySetInnerHTML={{ __html: term.body_html }}
											/>
										) : (
											<div class='prose prose-sm'>
												<p style={{ whiteSpace: 'pre-wrap' }}>{term.body}</p>
											</div>
										)}
									</div>
								)}

								{/* Row 4: Flush Lowercase Tags Strip */}
								{term.tags && term.tags.length > 0 && (
									<div class='jk-glossary-tags no-scrollbar'>
										{term.tags.map((tag) => (
											<TagBadge
												key={tag}
												tag={tag}
												variant='cell'
												className='jk-doc-tag-cell'
											/>
										))}
									</div>
								)}
							</div>
						)
					})}

					{visibleTerms.length === 0 && (
						<div class='jk-docs-frame-empty jk-docs-empty-full'>
							{t('no_terms_found')}
						</div>
					)}
				</div>
			</div>
		</main>
	)
}
