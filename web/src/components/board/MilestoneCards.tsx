import { Calendar, X } from 'lucide-preact'
import { useState } from 'preact/hooks'
import { navigateTo } from '../../router'
import type { Milestone } from '../../schemas/models'
import { filters, milestones, tasks } from '../../state/store'
import { t, tf } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'

export function MilestoneCards() {
	const milestoneList = milestones.value
	const allTasks = tasks.value
	const currentMilestone = filters.value.selectedMilestone
	const [showCompleted, setShowCompleted] = useState(false)

	if (milestoneList.length === 0) {
		return null
	}

	function isCompleted(m: Milestone): boolean {
		if (m.status === 'closed') return true
		const mTasks = allTasks.filter((t) => t.milestone === m.id)
		return mTasks.length > 0 && mTasks.every((t) => isDoneStatus(t.status))
	}

	const openMilestones = milestoneList.filter((m) => !isCompleted(m))
	const completedMilestones = milestoneList.filter((m) => isCompleted(m))

	const visibleMilestones = showCompleted ? milestoneList : openMilestones

	function handleMilestoneClick(mId: string) {
		if (currentMilestone === mId) {
			navigateTo('board')
		} else {
			navigateTo(`milestone/${mId}`)
		}
	}

	return (
		<section class='jk-milestones' aria-label={t('arial_milestones_roadmap')}>
			<div class='jk-milestones-scroll no-scrollbar'>
				{/* Sticky left close button when completed milestones are expanded */}
				{showCompleted && completedMilestones.length > 0 && (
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
				)}

				<div class='jk-milestones-strip'>
					{visibleMilestones.map((m) => {
						const isSelected = currentMilestone === m.id
						const mTasks = allTasks.filter((t) => t.milestone === m.id)
						const doneTasks = mTasks.filter((t) => isDoneStatus(t.status))
						const completed = isCompleted(m)
						const pct =
							mTasks.length > 0
								? Math.round((doneTasks.length / mTasks.length) * 100)
								: 0

						return (
							<button
								key={m.id}
								type='button'
								onClick={() => handleMilestoneClick(m.id)}
								aria-pressed={isSelected}
								aria-label={tf('arial_filter_by_milestone_card', {
									title: m.title,
								})}
								class='jk-milestone-card jk-glass-cell'
							>
								<div class='jk-milestone-head'>
									<h3 class='jk-milestone-title'>{m.title}</h3>
									<div class='jk-flex jk-items-center jk-gap-1 jk-shrink-0'>
										{completed && (
											<span
												class='jk-badge'
												data-size='xs'
												data-variant='success'
												title={t('arial_milestone_ready')}
											>
												done
											</span>
										)}
										{mTasks.length > 0 && (
											<span
												class='jk-mono jk-subtle'
												style={{ fontSize: 'var(--text-2xs)' }}
											>
												{doneTasks.length}/{mTasks.length}
											</span>
										)}
									</div>
								</div>
								{(m.target_timeframe || m.target_date) && (
									<div
										class='jk-milestone-timeframe'
										data-testid={`milestone-timeframe-${m.id}`}
									>
										<Calendar
											class='jk-icon-xs'
											style={{ color: 'var(--accent)' }}
											aria-hidden='true'
										/>
										<span class='jk-truncate'>
											{m.target_timeframe || m.target_date}
										</span>
									</div>
								)}
								{m.summary && (
									<p class='jk-milestone-summary jk-clamp-2'>{m.summary}</p>
								)}
								{mTasks.length > 0 && (
									<div class='jk-milestone-progress' aria-hidden='true'>
										<div
											class='jk-milestone-progress-bar'
											style={{ width: `${pct}%` }}
										/>
									</div>
								)}
							</button>
						)
					})}

					{!showCompleted && completedMilestones.length > 0 && (
						<button
							type='button'
							onClick={() => setShowCompleted(true)}
							class='jk-milestone-toggle-btn jk-glass-cell'
							aria-expanded={false}
							data-testid='milestones-show-completed'
						>
							{`${t('show_completed')} (${completedMilestones.length})`}
						</button>
					)}
				</div>
			</div>
		</section>
	)
}
