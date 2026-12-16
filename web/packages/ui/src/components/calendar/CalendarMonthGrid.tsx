import { Plus } from '@lucide/solid'
import { For, Show } from 'solid-js'
import type { Milestone, Task } from '../../schemas/models'
import type { CalendarDayInfo, CalendarWeekInfo } from '../../utils/date'
import { t, tf } from '../../utils/i18n'

export interface MilestoneSpan {
	milestone: Milestone
	startIndex: number // 0..6
	endIndex: number // 0..6
	isStart: boolean
	isEnd: boolean
}

export interface ScheduledTaskEntry {
	task: Task
	isTargeted: boolean
	isDone: boolean
}

export interface CalendarMonthGridProps {
	weeks: CalendarWeekInfo[]
	weekdayNames: string[]
	tasksByDate: Record<string, ScheduledTaskEntry[]>
	weekMilestoneSpans: MilestoneSpan[][]
	columnColorMap: Record<string, string>
	canCreateTask: boolean
	onDayNumberClick: (e: MouseEvent, day: CalendarDayInfo) => void
	onAddTaskForDate: (e: MouseEvent, dateKey: string) => void
	onTaskClick: (e: MouseEvent, taskId: string) => void
	onMilestoneClick: (e: MouseEvent, milestoneId: string) => void
	onMoreTasksClick: (e: MouseEvent, day: CalendarDayInfo) => void
}

export function CalendarMonthGrid(props: CalendarMonthGridProps) {
	return (
		<div class='jk-calendar-frame'>
			{/* Weekday Column Headers (Mon to Sun + empty Week corner on left) */}
			<div class='jk-calendar-weekdays' data-view='month'>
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

			{/* Calendar Week Rows */}
			<div class='jk-calendar-body'>
				<For
					each={props.weeks}
					keyed={(week) => `week-${week.weekNumber}-${week.weekYear}`}
				>
					{(week, weekIdx) => {
						const milestoneSpans = () =>
							props.weekMilestoneSpans[weekIdx()] || []

						return (
							<div
								class='jk-calendar-week'
								data-view='month'
								data-has-milestones={
									milestoneSpans().length > 0 ? 'true' : undefined
								}
								data-testid={`calendar-week-row-${week().weekNumber}`}
							>
								{/* Left Edge: Week Number Indicator */}
								<div
									class='jk-calendar-week-num'
									data-view='month'
									data-testid='calendar-week-number'
									title={tf('arial_week_title', { week: week().weekNumber })}
								>
									<span>{week().weekNumber}</span>
								</div>

								{/* 7 Days in Week Row */}
								<div class='jk-calendar-days' data-view='month'>
									{/* Desktop Milestone Timeline Track Overlay */}
									<Show when={milestoneSpans().length > 0}>
										<div
											class='jk-calendar-milestones-overlay'
											data-view='month'
										>
											<For
												each={milestoneSpans()}
												keyed={(span) => span.milestone.id}
											>
												{(span) => {
													const colSpan = () =>
														span().endIndex - span().startIndex + 1
													const percent = () =>
														Math.round(
															span().milestone.progress_percentage ?? 0,
														)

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
															<span class='jk-mono jk-shrink-0'>
																{percent()}%
															</span>
														</button>
													)
												}}
											</For>
										</div>
									</Show>

									{/* Day Cells (Monday to Sunday) */}
									<For each={week().days} keyed={(d) => d.dateKey}>
										{(day) => {
											const scheduled = () =>
												props.tasksByDate[day().dateKey] || []
											const hasOverflow = () => scheduled().length > 3
											const visibleTasks = () =>
												hasOverflow() ? scheduled().slice(0, 3) : scheduled()
											const overflowCount = () => scheduled().length - 3

											return (
												<div
													id={`calendar-day-col-${day().dateKey}`}
													class='jk-calendar-day'
													data-view='month'
													data-today={day().isToday ? 'true' : undefined}
													data-outside={
														!day().isCurrentMonth ? 'true' : undefined
													}
													data-testid={`calendar-day-${day().dateKey}`}
												>
													{/* Day Cell Header */}
													<div class='jk-calendar-day-head' data-view='month'>
														<div class='jk-calendar-day-head-left'>
															<button
																type='button'
																onClick={(e) =>
																	props.onDayNumberClick(e, day())
																}
																class='jk-calendar-day-num jk-glass-cell'
																data-view='month'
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
														</div>

														<div class='jk-calendar-day-head-right'>
															<Show when={props.canCreateTask}>
																<button
																	type='button'
																	onClick={(e) =>
																		props.onAddTaskForDate(e, day().dateKey)
																	}
																	class='jk-calendar-add-btn jk-glass-cell'
																	data-view='month'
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

													{/* Spacer for desktop milestone bar overlay */}
													<Show when={milestoneSpans().length > 0}>
														<div
															class='jk-calendar-milestone-spacer'
															data-view='month'
															style={{
																'block-size': `${milestoneSpans().length * 24}px`,
															}}
														/>
													</Show>

													{/* Task Chips Container */}
													<div class='jk-calendar-tasks' data-view='month'>
														<For
															each={visibleTasks()}
															keyed={(entry) => entry.task.id}
														>
															{(entry) => (
																<button
																	type='button'
																	onClick={(e) =>
																		props.onTaskClick(e, entry().task.id)
																	}
																	class='jk-calendar-task'
																	data-view='month'
																	data-targeted={
																		entry().isTargeted ? 'true' : 'false'
																	}
																	data-done={
																		entry().isDone ? 'true' : undefined
																	}
																	data-testid={`calendar-task-${entry().task.id}`}
																	title={tf('arial_task_status_title', {
																		title: entry().task.title,
																		status: entry().task.status,
																	})}
																>
																	<span
																		class='jk-dot'
																		data-size='sm'
																		style={{
																			'background-color':
																				props.columnColorMap[
																					entry().task.status
																				] || '#94a3b8',
																		}}
																		aria-hidden='true'
																	/>
																	<span class='jk-truncate'>
																		{entry().task.title}
																	</span>
																</button>
															)}
														</For>

														{/* "+N more" button: navigates directly to weekly view */}
														<Show when={hasOverflow()}>
															<div class='jk-calendar-more'>
																<button
																	type='button'
																	onClick={(e) =>
																		props.onMoreTasksClick(e, day())
																	}
																	class='jk-calendar-more-btn jk-glass-cell'
																	title={t('view_week_tasks')}
																	aria-label={tf('arial_more_tasks', {
																		count: overflowCount(),
																	})}
																	data-testid={`calendar-more-tasks-${day().dateKey}`}
																>
																	+{overflowCount()} {t('more')}
																</button>
															</div>
														</Show>
													</div>
												</div>
											)
										}}
									</For>
								</div>
							</div>
						)
					}}
				</For>
			</div>
		</div>
	)
}
