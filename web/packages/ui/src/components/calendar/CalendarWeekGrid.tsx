import { Plus } from '@lucide/solid'
import { createEffect, createSignal, For, Show } from 'solid-js'
import type { Milestone } from '../../schemas/models'
import {
	type CalendarWeekInfo,
	extractDateKey,
	monthName,
} from '../../utils/date'
import { t, tf } from '../../utils/i18n'
import type { MilestoneSpan, ScheduledTaskEntry } from './CalendarMonthGrid'

export interface CalendarWeekGridProps {
	week: CalendarWeekInfo
	currentDate: Date
	weekdayNames: string[]
	locale: string | undefined
	tasksByDate: Record<string, ScheduledTaskEntry[]>
	milestoneSpans: MilestoneSpan[]
	milestonesByDate: Record<string, Milestone[]>
	columnColorMap: Record<string, string>
	canCreateTask: boolean
	onAddTaskForDate: (e: MouseEvent, dateKey: string) => void
	onTaskClick: (e: MouseEvent, taskId: string) => void
	onMilestoneClick: (e: MouseEvent, milestoneId: string) => void
}

export function CalendarWeekGrid(props: CalendarWeekGridProps) {
	let weekScrollEl: HTMLDivElement | undefined
	const [activeMobileDay, setActiveMobileDay] = createSignal<string>('')

	function scrollWeekContainerToDay(dateKey: string) {
		const container = weekScrollEl
		const el = document.getElementById(`calendar-day-col-${dateKey}`)
		if (container && el) {
			const targetLeft =
				el.offsetLeft - (container.clientWidth - el.offsetWidth) / 2
			container.scrollTo({
				left: Math.max(0, targetLeft),
				behavior: 'smooth',
			})
		}
	}

	// Auto-scroll to current day column when week view opens or week changes
	createEffect(
		() => [props.currentDate, props.week] as const,
		([currentDate, week]) => {
			const currentKey = extractDateKey(currentDate.toISOString())
			const days = week.days
			const matchingDay = days.find((d) => d.dateKey === currentKey)
			const targetKey = matchingDay ? matchingDay.dateKey : days[0]?.dateKey
			if (targetKey) {
				setActiveMobileDay(targetKey)
				scrollWeekContainerToDay(targetKey)
			}
		},
	)

	function scrollToDay(dateKey: string) {
		setActiveMobileDay(dateKey)
		scrollWeekContainerToDay(dateKey)
	}

	function handleWeekScroll() {
		const el = weekScrollEl
		if (!el) return
		const scrollLeft = el.scrollLeft
		const viewCenter = scrollLeft + el.clientWidth / 2

		const days = props.week.days
		let closestDayKey = days[0]?.dateKey
		let minDistance = Infinity

		for (const day of days) {
			const dayEl = document.getElementById(`calendar-day-col-${day.dateKey}`)
			if (dayEl) {
				const dayCenter = dayEl.offsetLeft + dayEl.offsetWidth / 2
				const distance = Math.abs(viewCenter - dayCenter)
				if (distance < minDistance) {
					minDistance = distance
					closestDayKey = day.dateKey
				}
			}
		}

		if (closestDayKey && closestDayKey !== activeMobileDay()) {
			setActiveMobileDay(closestDayKey)
		}
	}

	return (
		<>
			{/* Mobile Week Days Quick Navigation Bar (< 768px) */}
			<nav
				class='jk-calendar-mobile-nav no-scrollbar'
				aria-label={t('arial_week_day_nav')}
				data-testid='week-day-quick-nav'
			>
				<For each={props.week.days} keyed={(day) => day.dateKey}>
					{(day) => {
						const count = () => (props.tasksByDate[day().dateKey] || []).length
						const dayName = () =>
							props.weekdayNames[day().dayOfWeekIndex] ?? props.weekdayNames[0]

						return (
							<button
								type='button'
								onClick={() => scrollToDay(day().dateKey)}
								class='jk-calendar-mobile-nav-btn jk-glass-cell'
								data-today={day().isToday ? 'true' : undefined}
								aria-pressed={
									activeMobileDay() === day().dateKey ? 'true' : 'false'
								}
								aria-label={tf('arial_calendar_day', {
									day: dayName(),
									date: day().date.getDate(),
									count: count(),
								})}
								data-testid={`quick-nav-day-${day().dateKey}`}
							>
								<span>{dayName()}</span>
								<span class='jk-mono'>{day().date.getDate()}</span>
								<Show when={count() > 0}>
									<span
										class='jk-badge jk-mono'
										data-size='xs'
										data-shape='pill'
										data-variant='neutral'
									>
										{count()}
									</span>
								</Show>
							</button>
						)
					}}
				</For>
			</nav>

			<div class='jk-calendar-frame'>
				{/* Weekday Column Headers (Mon to Sun + empty Week corner on left) */}
				<div class='jk-calendar-weekdays' data-view='week'>
					<div class='jk-calendar-weekday' aria-hidden='true' />
					<For each={props.weekdayNames} keyed={false}>
						{(dayName, idx) => (
							<div
								class='jk-calendar-weekday'
								data-weekend={idx === 5 || idx === 6 ? 'true' : undefined}
							>
								{dayName()}
							</div>
						)}
					</For>
				</div>

				{/* Single Week Row */}
				<div class='jk-calendar-body'>
					<div
						class='jk-calendar-week'
						data-view='week'
						data-has-milestones={
							props.milestoneSpans.length > 0 ? 'true' : undefined
						}
						data-testid={`calendar-week-row-${props.week.weekNumber}`}
					>
						{/* Left Edge: Week Number Indicator */}
						<div
							class='jk-calendar-week-num'
							data-view='week'
							data-testid='calendar-week-number'
							title={tf('arial_week_title', { week: props.week.weekNumber })}
						>
							<span>{props.week.weekNumber}</span>
						</div>

						{/* 7 Days in Week Row */}
						<div
							ref={(el) => {
								weekScrollEl = el
							}}
							onScroll={handleWeekScroll}
							data-testid='calendar-week-scroll-container'
							class='jk-calendar-days'
							data-view='week'
						>
							{/* Desktop Milestone Timeline Track Overlay */}
							<Show when={props.milestoneSpans.length > 0}>
								<div class='jk-calendar-milestones-overlay' data-view='week'>
									<For
										each={props.milestoneSpans}
										keyed={(span) => span.milestone.id}
									>
										{(span) => {
											const colSpan = () =>
												span().endIndex - span().startIndex + 1
											const percent = () =>
												Math.round(span().milestone.progress_percentage ?? 0)

											return (
												<button
													type='button'
													onClick={(e) =>
														props.onMilestoneClick(e, span().milestone.id)
													}
													class='jk-calendar-milestone-bar'
													data-closed={
														span().milestone.status === 'closed'
															? 'true'
															: undefined
													}
													style={{
														'margin-inline-start': `${(span().startIndex / 7) * 100}%`,
														'inline-size': `${(colSpan() / 7) * 100}%`,
													}}
													data-testid={`calendar-milestone-${span().milestone.id}`}
													title={tf('arial_milestone_progress', {
														title: span().milestone.title,
														percent: percent(),
													})}
												>
													<span class='jk-truncate'>
														{span().milestone.title}
													</span>
													<span class='jk-mono jk-shrink-0'>{percent()}%</span>
												</button>
											)
										}}
									</For>
								</div>
							</Show>

							{/* Day Cells (Monday to Sunday) */}
							<For each={props.week.days} keyed={(d) => d.dateKey}>
								{(day) => {
									const scheduled = () => props.tasksByDate[day().dateKey] || []
									const dayMs = () =>
										props.milestonesByDate[day().dateKey] || []

									return (
										<div
											id={`calendar-day-col-${day().dateKey}`}
											class='jk-calendar-day'
											data-view='week'
											data-today={day().isToday ? 'true' : undefined}
											data-testid={`calendar-day-${day().dateKey}`}
										>
											{/* Day Cell Header */}
											<div class='jk-calendar-day-head' data-view='week'>
												<div class='jk-calendar-day-head-left'>
													<span class='jk-calendar-mobile-day-label'>
														{props.weekdayNames[day().dayOfWeekIndex]
															?? props.weekdayNames[0]}
														, {day().date.getDate()}{' '}
														{monthName(
															day().date.getMonth(),
															'short',
															props.locale,
														)}
													</span>
													<button
														type='button'
														onClick={(e) => e.stopPropagation()}
														class='jk-calendar-day-num jk-glass-cell'
														data-view='week'
														data-today={day().isToday ? 'true' : undefined}
														title={tf('arial_view_week_tasks_date', {
															date: day().dateKey,
														})}
													>
														{day().dayOfMonth}
														<span class='jk-sr-only'>
															{' '}
															—{' '}
															{tf('arial_view_week_tasks_date', {
																date: day().dateKey,
															})}
														</span>
													</button>
													<Show when={day().isToday}>
														<span
															class='jk-badge jk-calendar-mobile-only jk-calendar-mobile-today'
															data-size='xs'
															data-variant='primary'
														>
															{t('today')}
														</span>
													</Show>
												</div>

												<div class='jk-calendar-day-head-right'>
													<Show when={scheduled().length > 0}>
														<span class='jk-calendar-mobile-count'>
															{scheduled().length}
														</span>
													</Show>
													<Show when={props.canCreateTask}>
														<button
															type='button'
															onClick={(e) =>
																props.onAddTaskForDate(e, day().dateKey)
															}
															class='jk-calendar-add-btn jk-glass-cell'
															data-view='week'
															title={t('add_task_date')}
															aria-label={tf('arial_add_task_date', {
																date: day().dateKey,
															})}
															data-testid={`calendar-add-task-${day().dateKey}`}
														>
															<Plus class='jk-icon-xs' aria-hidden='true' />
														</button>
													</Show>
												</div>
											</div>

											{/* Mobile In-Column Milestone Bars (Week View) */}
											<Show when={dayMs().length > 0}>
												<div class='jk-calendar-mobile-milestones'>
													<For each={dayMs()} keyed={(m) => m.id}>
														{(m) => {
															const percent = () =>
																Math.round(m().progress_percentage ?? 0)
															return (
																<button
																	type='button'
																	onClick={(e) =>
																		props.onMilestoneClick(e, m().id)
																	}
																	class='jk-calendar-milestone-bar'
																	data-closed={
																		m().status === 'closed' ? 'true' : undefined
																	}
																	title={tf('arial_milestone_progress', {
																		title: m().title,
																		percent: percent(),
																	})}
																>
																	<span class='jk-truncate'>{m().title}</span>
																	<span class='jk-mono jk-shrink-0'>
																		{percent()}%
																	</span>
																</button>
															)
														}}
													</For>
												</div>
											</Show>

											{/* Spacer for desktop milestone bar overlay */}
											<Show when={props.milestoneSpans.length > 0}>
												<div
													class='jk-calendar-milestone-spacer'
													data-view='week'
													style={{
														'block-size': `${props.milestoneSpans.length * 24}px`,
													}}
												/>
											</Show>

											{/* Task Chips Container */}
											<div class='jk-calendar-tasks' data-view='week'>
												<For
													each={scheduled()}
													keyed={(entry) => entry.task.id}
													fallback={
														<div class='jk-calendar-empty-mobile'>
															<span>{t('no_tasks_for_day')}</span>
														</div>
													}
												>
													{(entry) => (
														<button
															type='button'
															onClick={(e) =>
																props.onTaskClick(e, entry().task.id)
															}
															class='jk-calendar-task'
															data-view='week'
															data-targeted={
																entry().isTargeted ? 'true' : 'false'
															}
															data-done={entry().isDone ? 'true' : undefined}
															data-testid={`calendar-task-${entry().task.id}`}
															title={tf('arial_task_status_title', {
																title: entry().task.title,
																status: entry().task.status,
															})}
														>
															<span
																class='jk-dot'
																style={{
																	'background-color':
																		props.columnColorMap[entry().task.status]
																		|| '#94a3b8',
																}}
																aria-hidden='true'
															/>
															<span class='jk-clamp-3'>
																{entry().task.title}
															</span>
														</button>
													)}
												</For>
											</div>
										</div>
									)
								}}
							</For>
						</div>
					</div>
				</div>
			</div>
		</>
	)
}
