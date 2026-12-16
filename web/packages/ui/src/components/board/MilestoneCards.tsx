import { Calendar, X } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { navigateTo } from '../../router'
import type { Milestone } from '../../schemas/models'
import { filters, milestones, tasks } from '../../state/store'
import { t, tf } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'

export function MilestoneCards() {
	const [showCompleted, setShowCompleted] = createSignal(false)

	function isCompleted(m: Milestone): boolean {
		if (m.status === 'closed') return true
		const mTasks = tasks().filter((t) => t.milestone === m.id)
		return mTasks.length > 0 && mTasks.every((t) => isDoneStatus(t.status))
	}

	const openMilestones = createMemo(() =>
		milestones().filter((m) => !isCompleted(m)),
	)
	const completedMilestones = createMemo(() =>
		milestones().filter((m) => isCompleted(m)),
	)
	const visibleMilestones = createMemo(() =>
		showCompleted() ? milestones() : openMilestones(),
	)

	function handleMilestoneClick(mId: string) {
		if (filters().selectedMilestone === mId) {
			navigateTo('board')
		} else {
			navigateTo(`milestone/${mId}`)
		}
	}

	return (
		<Show when={milestones().length > 0}>
			<section class='jk-milestones' aria-label={t('arial_milestones_roadmap')}>
				<div class='jk-milestones-scroll no-scrollbar'>
					{/* Sticky left close button when completed milestones are expanded */}
					<Show when={showCompleted() && completedMilestones().length > 0}>
						<button
							type='button'
							onClick={() => setShowCompleted(false)}
							class='jk-milestone-close jk-glass-cell'
							aria-label={t('hide_completed')}
							title={t('hide_completed')}
							data-testid='milestones-hide-completed'
						>
							<X class='jk-icon-xs' aria-hidden='true' />
						</button>
					</Show>

					<div class='jk-milestones-strip'>
						<For each={visibleMilestones()} keyed={(m) => m.id}>
							{(m) => {
								const stats = createMemo(() => {
									const item = m()
									const mTasks = tasks().filter((t) => t.milestone === item.id)
									const doneCount = mTasks.filter((t) =>
										isDoneStatus(t.status),
									).length
									const completed =
										item.status === 'closed'
										|| (mTasks.length > 0 && doneCount === mTasks.length)
									const pct =
										mTasks.length > 0
											? Math.round((doneCount / mTasks.length) * 100)
											: 0
									return { total: mTasks.length, doneCount, completed, pct }
								})

								return (
									<button
										type='button'
										onClick={() => handleMilestoneClick(m().id)}
										aria-pressed={
											filters().selectedMilestone === m().id ? 'true' : 'false'
										}
										title={tf('arial_filter_by_milestone_card', {
											title: m().title,
										})}
										class='jk-milestone-card jk-glass-cell'
									>
										<span class='jk-sr-only'>{t('arial_filter_tasks')}: </span>
										<div class='jk-milestone-head'>
											<h3 class='jk-milestone-title'>{m().title}</h3>
											<div class='jk-flex jk-items-center jk-gap-1 jk-shrink-0'>
												<Show when={stats().completed}>
													<span
														class='jk-badge'
														data-size='xs'
														data-variant='success'
														title={t('arial_milestone_ready')}
													>
														done
													</span>
												</Show>
												<Show when={stats().total > 0}>
													<span
														class='jk-mono jk-subtle'
														style={{ 'font-size': 'var(--text-2xs)' }}
													>
														{stats().doneCount}/{stats().total}
													</span>
												</Show>
											</div>
										</div>
										<Show when={m().target_timeframe || m().target_date}>
											{(timeframe) => (
												<div
													class='jk-milestone-timeframe'
													data-testid={`milestone-timeframe-${m().id}`}
												>
													<Calendar
														class='jk-icon-xs'
														style={{ color: 'var(--accent)' }}
														aria-hidden='true'
													/>
													<span class='jk-truncate'>{timeframe()}</span>
												</div>
											)}
										</Show>
										<Show when={m().summary}>
											{(summary) => (
												<p class='jk-milestone-summary jk-clamp-2'>
													{summary()}
												</p>
											)}
										</Show>
										<Show when={stats().total > 0}>
											<div class='jk-milestone-progress' aria-hidden='true'>
												<div
													class='jk-milestone-progress-bar'
													style={{ width: `${stats().pct}%` }}
												/>
											</div>
										</Show>
									</button>
								)
							}}
						</For>

						<Show when={!showCompleted() && completedMilestones().length > 0}>
							<button
								type='button'
								onClick={() => setShowCompleted(true)}
								class='jk-milestone-toggle-btn jk-glass-cell'
								aria-expanded='false'
								data-testid='milestones-show-completed'
							>
								{`${t('show_completed')} (${completedMilestones().length})`}
							</button>
						</Show>
					</div>
				</div>
			</section>
		</Show>
	)
}
