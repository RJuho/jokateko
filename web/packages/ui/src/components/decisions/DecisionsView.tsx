import { ArrowLeft, Check, Link } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { navigateTo } from '../../router'
import type { Decision, DecisionStatus } from '../../schemas/models'
import {
	activeDecisionId,
	decisions,
	filters,
	glossary,
	milestones,
	referencedByDecisionIds,
	strategies,
	tasks,
} from '../../state/store'
import { isDarkTheme } from '../../state/theme'
import { CopyButton, CopyIdButton } from '../../ui/CopyButton'
import { MarkdownContent } from '../../ui/MarkdownContent'
import { formatBrowserDateTime } from '../../utils/date'
import { t, tf, uiLocale } from '../../utils/i18n'
import { matchesQuery, normalizeQuery } from '../../utils/search'
import { PriorityBadge, TagBadge } from '../common/Badge'
import { DecisionComposer } from './DecisionComposer'
import { DecisionStatusBadge, decisionStatusLabel } from './DecisionStatusBadge'
import { MediaGallery } from './MediaGallery'

type StatusFilter = 'all' | DecisionStatus

const STATUS_ORDER: Record<DecisionStatus, number> = {
	pending: 0,
	answered: 1,
	resolved: 2,
	dismissed: 3,
}

function compareDecisionsForList(a: Decision, b: Decision): number {
	const statusDiff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
	if (statusDiff !== 0) return statusDiff
	const aTime = a.changed_at || a.created_at || ''
	const bTime = b.changed_at || b.created_at || ''
	if (aTime !== bTime) {
		return aTime > bTime ? -1 : 1
	}
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function countLinkedItems(d: Decision, referencedByCount?: number): number {
	return (
		(d.tasks?.length ?? 0)
		+ (d.milestones?.length ?? 0)
		+ (d.strategies?.length ?? 0)
		+ (d.glossary?.length ?? 0)
		+ (d.decisions?.length ?? 0)
		+ (referencedByCount ?? referencedByDecisionIds(d).length)
	)
}

export function DecisionsView() {
	const [statusFilter, setStatusFilter] = createSignal<StatusFilter>('all')
	const [selectedTag, setSelectedTag] = createSignal<string | null>(null)

	const searchQuery = createMemo(() => normalizeQuery(filters().searchQuery))
	const locale = createMemo(() => uiLocale())

	const activeDecision = createMemo(() => {
		const id = activeDecisionId()
		if (!id) return null
		return decisions().find((d) => d.id === id) ?? null
	})

	const statusCounts = createMemo(() => {
		const all = decisions()
		const counts: Record<StatusFilter, number> = {
			all: all.length,
			pending: 0,
			answered: 0,
			resolved: 0,
			dismissed: 0,
		}
		for (const d of all) {
			counts[d.status] = (counts[d.status] ?? 0) + 1
		}
		return counts
	})

	const statusPills = createMemo<
		Array<{ id: StatusFilter; label: string; count: number; testId: string }>
	>(() => {
		const counts = statusCounts()
		return [
			{
				id: 'all',
				label: t('decision_status_all'),
				count: counts.all,
				testId: 'decision-filter-all',
			},
			{
				id: 'pending',
				label: decisionStatusLabel('pending'),
				count: counts.pending,
				testId: 'decision-filter-pending',
			},
			{
				id: 'answered',
				label: decisionStatusLabel('answered'),
				count: counts.answered,
				testId: 'decision-filter-answered',
			},
			{
				id: 'resolved',
				label: decisionStatusLabel('resolved'),
				count: counts.resolved,
				testId: 'decision-filter-resolved',
			},
			{
				id: 'dismissed',
				label: decisionStatusLabel('dismissed'),
				count: counts.dismissed,
				testId: 'decision-filter-dismissed',
			},
		]
	})

	const visibleDecisions = createMemo(() => {
		const status = statusFilter()
		const tag = selectedTag()
		const q = searchQuery()
		return decisions()
			.filter((d) => {
				if (status !== 'all' && d.status !== status) return false
				if (tag !== null && !d.tags?.includes(tag)) return false
				return matchesQuery(d, q)
			})
			.sort(compareDecisionsForList)
	})

	function toggleTag(tag: string) {
		setSelectedTag((prev) => (prev === tag ? null : tag))
	}

	return (
		<main class='jk-docs-page jk-decisions-page'>
			<div class='jk-docs-frame'>
				<Show
					when={activeDecisionId()}
					fallback={
						<>
							<div class='jk-docs-header'>
								<h1 class='jk-docs-title'>{t('decisions_title')}</h1>
								<p class='jk-docs-subtitle'>{t('decisions_subtitle')}</p>
							</div>

							{/* Status Filter Strip */}
							<div class='jk-tier-strip no-scrollbar'>
								<For each={statusPills()} keyed={(p) => p.id}>
									{(pill) => (
										<button
											type='button'
											onClick={() => setStatusFilter(pill().id)}
											class='jk-tier-btn jk-glass-cell'
											title={tf('arial_filter_decisions_by', {
												status: pill().label,
											})}
											aria-pressed={
												statusFilter() === pill().id ? 'true' : 'false'
											}
											data-testid={pill().testId}
										>
											<span>{pill().label}</span>
											<span class='jk-decision-filter-count jk-mono'>
												{pill().count}
											</span>
										</button>
									)}
								</For>
							</div>

							{/* Active Tag Filter indicator */}
							<Show when={selectedTag()}>
								{(tag) => (
									<div class='jk-decision-active-filter-bar'>
										<TagBadge
											tag={tag()}
											variant='cell'
											selected
											onClick={() => setSelectedTag(null)}
											className='jk-doc-tag-cell'
										/>
									</div>
								)}
							</Show>

							{/* Decisions Card List */}
							<div class='jk-decisions-list' data-testid='decisions-list'>
								<For
									each={visibleDecisions()}
									keyed={(d) => d.id}
									fallback={
										<div
											class='jk-docs-frame-empty'
											data-testid='decisions-empty'
										>
											{t('no_decisions_found')}
										</div>
									}
								>
									{(d) => {
										const linkedCount = createMemo(() => countLinkedItems(d()))
										return (
											<article
												class='jk-decision-card'
												data-status={d().status}
												data-testid={`decision-card-${d().id}`}
											>
												<div class='jk-strategy-card-head'>
													<div class='jk-decision-card-meta-left'>
														<span class='jk-decision-head-cell'>
															<DecisionStatusBadge
																status={d().status}
																testId={`decision-status-${d().id}`}
															/>
														</span>
														<PriorityBadge
															priority={d().priority}
															variant='cell'
															className='jk-decision-priority-cell'
														/>
													</div>

													<div class='jk-strategy-card-controls'>
														<CopyIdButton
															value={d().id}
															copiedText={t('id_copied')}
															title={t('arial_click_to_copy_id')}
															copiedTitle={t('arial_id_copied')}
															ariaLabel={tf('arial_copy_decision_id', {
																id: d().id,
															})}
															className='jk-strategy-copy-id'
															stopPropagation
														/>

														<CopyButton
															text={() =>
																typeof window !== 'undefined'
																	? `${window.location.origin}${window.location.pathname}#decision/${d().id}`
																	: ''
															}
															className='jk-doc-link-btn jk-glass-cell'
															title={t('arial_copy_decision_link_title')}
															copiedTitle={t('arial_link_copied')}
															ariaLabel={tf('arial_copy_decision_link', {
																id: d().id,
															})}
															stopPropagation
															label={
																<Link class='jk-icon-sm' aria-hidden='true' />
															}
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

												<div class='jk-doc-stretch-area jk-strategy-main'>
													<button
														type='button'
														onClick={() => navigateTo(`decision/${d().id}`)}
														class='jk-doc-stretch-btn'
														title={tf('arial_open_decision', {
															title: d().title,
														})}
														data-testid={`decision-open-${d().id}`}
													>
														<h2 class='jk-doc-card-title'>{d().title}</h2>
													</button>

													<Show when={d().summary}>
														{(summary) => (
															<p class='jk-doc-summary'>{summary()}</p>
														)}
													</Show>
												</div>

												<div class='jk-decision-card-foot no-scrollbar'>
													<Show when={d().tags && d().tags.length > 0}>
														<For each={d().tags}>
															{(tag) => (
																<TagBadge
																	tag={tag}
																	variant='cell'
																	selected={selectedTag() === tag}
																	onClick={() => toggleTag(tag)}
																	className='jk-doc-tag-cell'
																/>
															)}
														</For>
													</Show>

													<div class='jk-decision-card-foot-meta jk-mono'>
														<Show when={linkedCount() > 0}>
															<span class='jk-decision-foot-cell'>
																{`${t('decision_linked_entities')}: ${linkedCount()}`}
															</span>
														</Show>
														<Show when={d().created_at}>
															{(createdAt) => (
																<span class='jk-decision-foot-cell'>
																	{formatBrowserDateTime(createdAt(), locale())}
																</span>
															)}
														</Show>
													</div>
												</div>
											</article>
										)
									}}
								</For>
							</div>
						</>
					}
				>
					<Show
						when={activeDecision()}
						fallback={
							<div class='jk-decision-missing'>
								<div class='jk-decision-detail-topbar'>
									<button
										type='button'
										class='jk-tier-btn jk-glass-cell'
										onClick={() => navigateTo('decisions')}
										data-testid='decision-back-btn'
									>
										<ArrowLeft class='jk-icon-sm' aria-hidden='true' />
										<span>{t('decision_back_to_list')}</span>
									</button>
								</div>
								<div class='jk-docs-frame-empty'>{t('no_decisions_found')}</div>
							</div>
						}
					>
						{(dec) => <DecisionDetail decision={dec()} locale={locale()} />}
					</Show>
				</Show>
			</div>
		</main>
	)
}

function DecisionDetail(props: { decision: Decision; locale?: string }) {
	const referencedBy = createMemo(() => referencedByDecisionIds(props.decision))
	const hasLinkedEntities = createMemo(
		() => countLinkedItems(props.decision, referencedBy().length) > 0,
	)

	const hasQuestionContent = createMemo(
		() =>
			Boolean(props.decision.question_html)
			|| Boolean(
				props.decision.question && props.decision.question.trim() !== '',
			),
	)

	const hasQuestionMedia = createMemo(
		() => (props.decision.question_media?.length ?? 0) > 0,
	)

	function resolveTaskTitle(id: string): string {
		return tasks().find((item) => item.id === id)?.title || id
	}

	function resolveMilestoneTitle(id: string): string {
		return milestones().find((item) => item.id === id)?.title || id
	}

	function resolveStrategyTitle(id: string): string {
		return strategies().find((item) => item.id === id)?.title || id
	}

	function resolveGlossaryTitle(id: string): string {
		return glossary().find((item) => item.id === id)?.title || id
	}

	function resolveDecisionTitle(id: string): string {
		return decisions().find((item) => item.id === id)?.title || id
	}

	return (
		<article
			class='jk-decision-detail'
			data-testid={`decision-detail-${props.decision.id}`}
		>
			{/* Top Navigation & Metadata Hairline Bar */}
			<div class='jk-decision-detail-topbar'>
				<div class='jk-decision-detail-top-left no-scrollbar'>
					<button
						type='button'
						class='jk-tier-btn jk-glass-cell jk-decision-back-btn'
						onClick={() => navigateTo('decisions')}
						data-testid='decision-back-btn'
					>
						<ArrowLeft class='jk-icon-sm' aria-hidden='true' />
						<span>{t('decision_back_to_list')}</span>
					</button>

					<span class='jk-decision-head-cell'>
						<DecisionStatusBadge
							status={props.decision.status}
							testId='decision-detail-status'
						/>
					</span>

					<PriorityBadge
						priority={props.decision.priority}
						variant='cell'
						className='jk-decision-priority-cell'
					/>
				</div>

				<div class='jk-strategy-card-controls'>
					<CopyIdButton
						value={props.decision.id}
						copiedText={t('id_copied')}
						title={t('arial_click_to_copy_id')}
						copiedTitle={t('arial_id_copied')}
						ariaLabel={tf('arial_copy_decision_id', {
							id: props.decision.id,
						})}
						className='jk-strategy-copy-id'
					/>

					<CopyButton
						text={() =>
							typeof window !== 'undefined'
								? `${window.location.origin}${window.location.pathname}#decision/${props.decision.id}`
								: ''
						}
						className='jk-doc-link-btn jk-glass-cell'
						title={t('arial_copy_decision_link_title')}
						copiedTitle={t('arial_link_copied')}
						ariaLabel={tf('arial_copy_decision_link', {
							id: props.decision.id,
						})}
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

			{/* Title & Summary */}
			<div class='jk-docs-header'>
				<h1 class='jk-docs-title'>{props.decision.title}</h1>
				<Show when={props.decision.summary}>
					{(summary) => <p class='jk-docs-subtitle'>{summary()}</p>}
				</Show>
			</div>

			{/* Actors & Timestamps Strip */}
			<Show
				when={
					props.decision.asked_by
					|| props.decision.answered_by
					|| props.decision.created_at
					|| props.decision.answered_at
					|| props.decision.resolved_at
				}
			>
				<div class='jk-task-detail-timestamps'>
					<Show when={props.decision.asked_by}>
						{(askedBy) => (
							<span class='jk-modal-ts-cell'>
								{t('decision_asked_by')}{' '}
								<span class='jk-mono jk-muted'>{askedBy()}</span>
							</span>
						)}
					</Show>
					<Show when={props.decision.answered_by}>
						{(answeredBy) => (
							<span class='jk-modal-ts-cell'>
								{t('decision_answered_by')}{' '}
								<span class='jk-mono jk-muted'>{answeredBy()}</span>
							</span>
						)}
					</Show>
					<Show when={props.decision.created_at}>
						{(createdAt) => (
							<span class='jk-modal-ts-cell'>
								{t('task_created_label')}{' '}
								<span class='jk-mono jk-muted'>
									{formatBrowserDateTime(createdAt(), props.locale)}
								</span>
							</span>
						)}
					</Show>
					<Show when={props.decision.answered_at}>
						{(answeredAt) => (
							<span class='jk-modal-ts-cell'>
								{t('decision_answered_at')}{' '}
								<span class='jk-mono jk-muted'>
									{formatBrowserDateTime(answeredAt(), props.locale)}
								</span>
							</span>
						)}
					</Show>
					<Show when={props.decision.resolved_at}>
						{(resolvedAt) => (
							<span class='jk-modal-ts-cell'>
								{t('decision_resolved_at')}{' '}
								<span class='jk-mono jk-muted'>
									{formatBrowserDateTime(resolvedAt(), props.locale)}
								</span>
							</span>
						)}
					</Show>
				</div>
			</Show>

			{/* Tags Strip */}
			<Show when={props.decision.tags && props.decision.tags.length > 0}>
				<div class='jk-strategy-tags no-scrollbar'>
					<For each={props.decision.tags}>
						{(tag) => (
							<TagBadge tag={tag} variant='cell' className='jk-doc-tag-cell' />
						)}
					</For>
				</div>
			</Show>

			{/* Question Section */}
			<Show when={hasQuestionContent() || hasQuestionMedia()}>
				<section
					class='jk-decision-section'
					data-testid='decision-question-section'
				>
					<div class='jk-decision-section-bar'>
						<h2 class='jk-section-label'>{t('decision_question')}</h2>
					</div>
					<Show when={hasQuestionContent()}>
						<div class='jk-decision-prose-pad'>
							<MarkdownContent
								html={props.decision.question_html}
								fallbackText={props.decision.question}
								isDark={isDarkTheme()}
							/>
						</div>
					</Show>
					<Show when={hasQuestionMedia()}>
						<div class='jk-decision-media-pad'>
							<MediaGallery
								items={props.decision.question_media}
								testId='decision-question-media'
							/>
						</div>
					</Show>
				</section>
			</Show>

			{/* Options & Answer Composer / Read-Only Summary */}
			<DecisionComposer decision={props.decision} />

			{/* Linked Items & Reverse References */}
			<Show when={hasLinkedEntities()}>
				<section
					class='jk-decision-section'
					data-testid='decision-linked-entities'
				>
					<div class='jk-decision-section-bar'>
						<h2 class='jk-section-label'>{t('decision_linked_entities')}</h2>
					</div>

					<div class='jk-decision-links-body'>
						<Show
							when={
								(props.decision.tasks?.length ?? 0) > 0
								|| (props.decision.milestones?.length ?? 0) > 0
								|| (props.decision.strategies?.length ?? 0) > 0
								|| (props.decision.glossary?.length ?? 0) > 0
								|| (props.decision.decisions?.length ?? 0) > 0
							}
						>
							<div class='jk-decision-link-chips'>
								<For each={props.decision.tasks ?? []}>
									{(taskId) => (
										<button
											type='button'
											class='jk-decision-link-chip jk-glass-cell'
											onClick={() => navigateTo(`task/${taskId}`)}
											data-testid={`decision-link-task-${taskId}`}
										>
											<span
												class='jk-badge'
												data-variant='outline'
												data-size='xs'
											>
												{t('board')}
											</span>
											<span class='jk-truncate'>
												{resolveTaskTitle(taskId)}
											</span>
										</button>
									)}
								</For>

								<For each={props.decision.milestones ?? []}>
									{(msId) => (
										<button
											type='button'
											class='jk-decision-link-chip jk-glass-cell'
											onClick={() => navigateTo(`milestone/${msId}`)}
											data-testid={`decision-link-milestone-${msId}`}
										>
											<span
												class='jk-badge'
												data-variant='outline'
												data-size='xs'
											>
												{t('milestones')}
											</span>
											<span class='jk-truncate'>
												{resolveMilestoneTitle(msId)}
											</span>
										</button>
									)}
								</For>

								<For each={props.decision.strategies ?? []}>
									{(stratId) => (
										<button
											type='button'
											class='jk-decision-link-chip jk-glass-cell'
											onClick={() => navigateTo(`strategy/${stratId}`)}
											data-testid={`decision-link-strategy-${stratId}`}
										>
											<span
												class='jk-badge'
												data-variant='outline'
												data-size='xs'
											>
												{t('strategies')}
											</span>
											<span class='jk-truncate'>
												{resolveStrategyTitle(stratId)}
											</span>
										</button>
									)}
								</For>

								<For each={props.decision.glossary ?? []}>
									{(glossId) => (
										<button
											type='button'
											class='jk-decision-link-chip jk-glass-cell'
											onClick={() => navigateTo(`glossary/${glossId}`)}
											data-testid={`decision-link-glossary-${glossId}`}
										>
											<span
												class='jk-badge'
												data-variant='outline'
												data-size='xs'
											>
												{t('glossary')}
											</span>
											<span class='jk-truncate'>
												{resolveGlossaryTitle(glossId)}
											</span>
										</button>
									)}
								</For>

								<For each={props.decision.decisions ?? []}>
									{(decId) => (
										<button
											type='button'
											class='jk-decision-link-chip jk-glass-cell'
											onClick={() => navigateTo(`decision/${decId}`)}
											data-testid={`decision-link-decision-${decId}`}
										>
											<span
												class='jk-badge'
												data-variant='outline'
												data-size='xs'
											>
												{t('decisions')}
											</span>
											<span class='jk-truncate'>
												{resolveDecisionTitle(decId)}
											</span>
										</button>
									)}
								</For>
							</div>
						</Show>

						<Show when={referencedBy().length > 0}>
							<div
								class='jk-decision-refby-group'
								data-testid='decision-referenced-by'
							>
								<h3 class='jk-section-label'>{t('decision_referenced_by')}</h3>
								<div class='jk-decision-link-chips'>
									<For each={referencedBy()}>
										{(decId) => (
											<button
												type='button'
												class='jk-decision-link-chip jk-glass-cell'
												onClick={() => navigateTo(`decision/${decId}`)}
												data-testid={`decision-refby-${decId}`}
											>
												<span
													class='jk-badge'
													data-variant='ghost'
													data-size='xs'
												>
													{t('decisions')}
												</span>
												<span class='jk-truncate'>
													{resolveDecisionTitle(decId)}
												</span>
											</button>
										)}
									</For>
								</div>
							</div>
						</Show>
					</div>
				</section>
			</Show>
		</article>
	)
}
