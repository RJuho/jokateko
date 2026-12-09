import { ChevronLeft, ChevronRight, Plus } from 'lucide-preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { navigateTo, navigateToCalendar } from '../../router'
import type { Milestone, Task } from '../../schemas/models'
import {
	calendarCurrentDate,
	calendarViewMode,
	config,
	createTaskInitialTargetDate,
	filteredTasks,
	filters,
	isCreateTaskModalOpen,
	milestones,
	mode,
} from '../../state/store'
import {
	type CalendarDayInfo,
	type CalendarWeekInfo,
	extractDateKey,
	formatMonthYearTitle,
	formatWeekTitle,
	formatYearMonth,
	formatYearWeek,
	getISOWeek,
	getMonthCalendarWeeks,
	getWeekCalendar,
	monthName,
	weekdayName,
} from '../../utils/date'
import { t, tf, uiLocale } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'
import { FilterBar } from '../common/FilterBar'

interface MilestoneSpan {
	milestone: Milestone
	startIndex: number // 0..6
	endIndex: number // 0..6
	isStart: boolean
	isEnd: boolean
}

export function CalendarView() {
	const currentDate = calendarCurrentDate.value
	const viewMode = calendarViewMode.value
	const isWeekView = viewMode === 'week'
	const taskList = filteredTasks.value
	const allMilestones = milestones.value
	const columns = config.value.board.columns

	// Mobile week column horizontal scroll state & ref
	const weekScrollRef = useRef<HTMLDivElement>(null)
	const [activeMobileDay, setActiveMobileDay] = useState<string>('')

	// Weekday and month names come from Intl in the project (or browser) locale
	const locale = uiLocale()
	const weekdayNames = useMemo(
		() => Array.from({ length: 7 }, (_, i) => weekdayName(i, 'short', locale)),
		[locale],
	)

	// Month / Year or Week Title
	const currentYear = currentDate.getFullYear()
	const currentMonth = currentDate.getMonth()

	const periodTitle = useMemo(() => {
		if (isWeekView) {
			const { year: isoYear, week: isoWeek } = getISOWeek(currentDate)
			return formatWeekTitle(isoYear, isoWeek, locale)
		}
		return formatMonthYearTitle(currentYear, currentMonth, locale)
	}, [isWeekView, currentDate, currentYear, currentMonth, locale])

	// Calculate weeks and days based on viewMode
	const weeks: CalendarWeekInfo[] = useMemo(() => {
		if (isWeekView) {
			const { year: isoYear, week: isoWeek } = getISOWeek(currentDate)
			return [getWeekCalendar(isoYear, isoWeek)]
		}
		return getMonthCalendarWeeks(currentYear, currentMonth)
	}, [isWeekView, currentDate, currentYear, currentMonth])

	// Map column id to color
	const columnColorMap = useMemo(() => {
		const map: Record<string, string> = {}
		for (const col of columns) {
			map[col.id] = col.color
		}
		return map
	}, [columns])

	// Index tasks by scheduled date key
	const tasksByDate = useMemo(() => {
		const map: Record<
			string,
			{ task: Task; isTargeted: boolean; isDone: boolean }[]
		> = {}

		for (const task of taskList) {
			const isDone = isDoneStatus(task.status)
			let dateKey: string | null = null
			let isTargeted = false

			if (isDone) {
				dateKey = extractDateKey(task.changed_at)
			} else if (task.target_at) {
				dateKey = extractDateKey(task.target_at)
				isTargeted = true
			} else {
				dateKey = extractDateKey(task.changed_at)
				isTargeted = false
			}

			if (dateKey) {
				if (!map[dateKey]) {
					map[dateKey] = []
				}
				map[dateKey].push({ task, isTargeted, isDone })
			}
		}

		return map
	}, [taskList])

	// Calculate milestone spans per week row
	const weekMilestoneSpans = useMemo(() => {
		const activeMilestoneId = filters.value.selectedMilestone

		return weeks.map((week) => {
			const weekStartKey = week.days[0].dateKey
			const weekEndKey = week.days[6].dateKey
			const dayKeys = week.days.map((d) => d.dateKey)
			const spans: MilestoneSpan[] = []

			for (const m of allMilestones) {
				if (activeMilestoneId && m.id !== activeMilestoneId) {
					continue
				}

				let startKey = extractDateKey(m.target_start_at || m.target_date)
				let endKey = extractDateKey(
					m.target_end_at || m.target_date || m.target_start_at,
				)

				if (!startKey && !endKey) continue
				if (!startKey) startKey = endKey
				if (!endKey) endKey = startKey
				if (!startKey || !endKey) continue

				if (startKey > endKey) {
					const tmp = startKey
					startKey = endKey
					endKey = tmp
				}

				if (startKey <= weekEndKey && endKey >= weekStartKey) {
					let startIndex = 0
					let endIndex = 6

					for (let i = 0; i < 7; i++) {
						if (dayKeys[i] >= startKey) {
							startIndex = i
							break
						}
					}
					for (let i = 6; i >= 0; i--) {
						if (dayKeys[i] <= endKey) {
							endIndex = i
							break
						}
					}

					spans.push({
						milestone: m,
						startIndex,
						endIndex,
						isStart: startKey >= weekStartKey,
						isEnd: endKey <= weekEndKey,
					})
				}
			}

			return spans
		})
	}, [weeks, allMilestones, filters.value.selectedMilestone])

	// Map milestones to dates for mobile week view
	const milestonesByDate = useMemo(() => {
		const map: Record<string, Milestone[]> = {}
		const activeMilestoneId = filters.value.selectedMilestone

		for (const m of allMilestones) {
			if (activeMilestoneId && m.id !== activeMilestoneId) {
				continue
			}

			let startKey = extractDateKey(m.target_start_at || m.target_date)
			let endKey = extractDateKey(
				m.target_end_at || m.target_date || m.target_start_at,
			)

			if (!startKey && !endKey) continue
			if (!startKey) startKey = endKey
			if (!endKey) endKey = startKey
			if (!startKey || !endKey) continue

			if (startKey > endKey) {
				const tmp = startKey
				startKey = endKey
				endKey = tmp
			}

			if (isWeekView && weeks[0]) {
				for (const d of weeks[0].days) {
					if (d.dateKey >= startKey && d.dateKey <= endKey) {
						if (!map[d.dateKey]) map[d.dateKey] = []
						map[d.dateKey].push(m)
					}
				}
			}
		}

		return map
	}, [allMilestones, filters.value.selectedMilestone, isWeekView, weeks])

	function scrollWeekContainerToDay(dateKey: string) {
		const container = weekScrollRef.current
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

	// Auto-scroll to current day column when week view opens on mobile
	useEffect(() => {
		if (isWeekView && weeks[0]) {
			const currentKey = extractDateKey(currentDate.toISOString())
			const days = weeks[0].days
			const matchingDay = days.find((d) => d.dateKey === currentKey)
			const targetKey = matchingDay ? matchingDay.dateKey : days[0]?.dateKey
			if (targetKey) {
				setActiveMobileDay(targetKey)
				scrollWeekContainerToDay(targetKey)
			}
		}
	}, [isWeekView, currentDate, weeks])

	function scrollToDay(dateKey: string) {
		setActiveMobileDay(dateKey)
		scrollWeekContainerToDay(dateKey)
	}

	function handleWeekScroll() {
		if (!isWeekView) return
		const el = weekScrollRef.current
		if (!el) return
		const scrollLeft = el.scrollLeft
		const viewCenter = scrollLeft + el.clientWidth / 2

		const days = weeks[0]?.days || []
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

		if (closestDayKey && closestDayKey !== activeMobileDay) {
			setActiveMobileDay(closestDayKey)
		}
	}

	// Navigation actions
	function handlePrev() {
		const d = new Date(currentDate)
		if (isWeekView) {
			d.setDate(d.getDate() - 7)
			calendarCurrentDate.value = d
			navigateToCalendar({ period: formatYearWeek(d) })
		} else {
			d.setMonth(d.getMonth() - 1)
			calendarCurrentDate.value = d
			navigateToCalendar({ period: formatYearMonth(d) })
		}
	}

	function handleNext() {
		const d = new Date(currentDate)
		if (isWeekView) {
			d.setDate(d.getDate() + 7)
			calendarCurrentDate.value = d
			navigateToCalendar({ period: formatYearWeek(d) })
		} else {
			d.setMonth(d.getMonth() + 1)
			calendarCurrentDate.value = d
			navigateToCalendar({ period: formatYearMonth(d) })
		}
	}

	function handleToday() {
		const today = new Date()
		calendarCurrentDate.value = today
		if (isWeekView) {
			navigateToCalendar({ period: formatYearWeek(today) })
		} else {
			navigateToCalendar({ period: formatYearMonth(today) })
		}
	}

	function handleSwitchView(nextMode: 'month' | 'week') {
		calendarViewMode.value = nextMode
		if (nextMode === 'week') {
			navigateToCalendar({ period: formatYearWeek(currentDate) })
		} else {
			navigateToCalendar({ period: formatYearMonth(currentDate) })
		}
	}

	// Same rule as the board column "+": creating needs the live daemon and a
	// creatable default state. Static exports and client mode have no backend.
	const boardCfg = config.value.board
	const creatableStates = boardCfg.creatable_states ?? ['backlog']
	const canCreateTask =
		mode.value === 'live'
		&& (creatableStates.length === 0
			|| creatableStates.includes(boardCfg.default_create_state || 'backlog'))

	function handleAddTaskForDate(e: MouseEvent, dateKey: string) {
		e.stopPropagation()
		if (!canCreateTask) {
			return
		}
		createTaskInitialTargetDate.value = `${dateKey}T09:00`
		isCreateTaskModalOpen.value = true
	}

	function handleDayNumberClick(e: MouseEvent, day: CalendarDayInfo) {
		e.stopPropagation()
		if (!isWeekView) {
			calendarCurrentDate.value = day.date
			calendarViewMode.value = 'week'
			navigateToCalendar({ period: formatYearWeek(day.date) })
		}
	}

	function handleTaskClick(e: MouseEvent, taskId: string) {
		e.stopPropagation()
		navigateToCalendar({ taskId })
	}

	function handleMilestoneClick(e: MouseEvent, milestoneId: string) {
		e.stopPropagation()
		navigateTo(`milestone/${milestoneId}`)
	}

	return (
		<main class='jk-calendar' data-testid='calendar-view'>
			{/* Calendar Controls & Month/Week Bar: flush Swiss Grid */}
			<section class='jk-calendar-toolbar' aria-label={t('arial_calendar_nav')}>
				<div class='jk-calendar-nav-group'>
					<button
						type='button'
						onClick={handlePrev}
						class='jk-calendar-nav-btn jk-glass-cell'
						data-shape='square'
						aria-label={t('arial_prev_month')}
						data-testid='calendar-prev-button'
					>
						<ChevronLeft class='jk-icon-md' aria-hidden='true' />
					</button>
					<button
						type='button'
						onClick={handleToday}
						class='jk-calendar-nav-btn jk-glass-cell'
						aria-label={t('arial_today_btn')}
						data-testid='calendar-today-button'
					>
						{t('today')}
					</button>
					<button
						type='button'
						onClick={handleNext}
						class='jk-calendar-nav-btn jk-glass-cell'
						data-shape='square'
						aria-label={t('arial_next_month')}
						data-testid='calendar-next-button'
					>
						<ChevronRight class='jk-icon-md' aria-hidden='true' />
					</button>
				</div>

				<div class='jk-calendar-title-cell'>
					<h2 class='jk-calendar-title' data-testid='calendar-period-title'>
						{periodTitle}
					</h2>
				</div>

				<div class='jk-calendar-view-group'>
					<button
						type='button'
						onClick={() => handleSwitchView('month')}
						class='jk-calendar-nav-btn jk-glass-cell'
						aria-pressed={viewMode === 'month'}
						aria-label={t('arial_month_view')}
						data-testid='calendar-view-month'
					>
						{t('month')}
					</button>
					<button
						type='button'
						onClick={() => handleSwitchView('week')}
						class='jk-calendar-nav-btn jk-glass-cell'
						aria-pressed={viewMode === 'week'}
						aria-label={t('arial_week_view')}
						data-testid='calendar-view-week'
					>
						{t('week')}
					</button>
				</div>
			</section>

			{/* FilterBar Integration */}
			<div class='jk-shrink-0'>
				<FilterBar />
			</div>

			{/* Calendar Grid Container */}
			<div class='jk-calendar-stage'>
				{/* Mobile Week Days Quick Navigation Bar (< 768px) */}
				{isWeekView && weeks[0] && (
					<nav
						class='jk-calendar-mobile-nav no-scrollbar'
						aria-label={t('arial_week_day_nav')}
						data-testid='week-day-quick-nav'
					>
						{weeks[0].days.map((day) => {
							const isSelected = activeMobileDay === day.dateKey
							const count = (tasksByDate[day.dateKey] || []).length
							const dayName =
								weekdayNames[day.dayOfWeekIndex] ?? weekdayNames[0]

							return (
								<button
									key={day.dateKey}
									type='button'
									onClick={() => scrollToDay(day.dateKey)}
									class='jk-calendar-mobile-nav-btn jk-glass-cell'
									data-today={day.isToday ? 'true' : undefined}
									aria-pressed={isSelected}
									aria-label={tf('arial_calendar_day', {
										day: dayName,
										date: day.date.getDate(),
										count,
									})}
									data-testid={`quick-nav-day-${day.dateKey}`}
								>
									<span>{dayName}</span>
									<span class='jk-mono'>{day.date.getDate()}</span>
									{count > 0 && (
										<span
											class='jk-badge jk-mono'
											data-size='xs'
											data-shape='pill'
											data-variant='neutral'
										>
											{count}
										</span>
									)}
								</button>
							)
						})}
					</nav>
				)}

				<div class='jk-calendar-frame'>
					{/* Weekday Column Headers (Mon to Sun + empty Week corner on left) */}
					<div class='jk-calendar-weekdays' data-view={viewMode}>
						<div class='jk-calendar-weekday' aria-hidden='true' />
						{weekdayNames.map((dayName, idx) => (
							<div
								key={idx}
								class='jk-calendar-weekday'
								data-weekend={idx === 5 || idx === 6 ? 'true' : undefined}
							>
								{dayName}
							</div>
						))}
					</div>

					{/* Calendar Week Rows */}
					<div class='jk-calendar-body'>
						{weeks.map((week, weekIdx) => {
							const milestoneSpans = weekMilestoneSpans[weekIdx] || []

							return (
								<div
									key={`week-${week.weekNumber}-${week.weekYear}`}
									class='jk-calendar-week'
									data-view={viewMode}
									data-has-milestones={
										milestoneSpans.length > 0 ? 'true' : undefined
									}
									data-testid={`calendar-week-row-${week.weekNumber}`}
								>
									{/* Left Edge: Week Number Indicator */}
									<div
										class='jk-calendar-week-num'
										data-view={viewMode}
										data-testid='calendar-week-number'
										title={tf('arial_week_title', { week: week.weekNumber })}
									>
										<span>{week.weekNumber}</span>
									</div>

									{/* 7 Days in Week Row */}
									<div
										ref={isWeekView ? weekScrollRef : undefined}
										onScroll={isWeekView ? handleWeekScroll : undefined}
										data-testid={
											isWeekView ? 'calendar-week-scroll-container' : undefined
										}
										class='jk-calendar-days'
										data-view={viewMode}
									>
										{/* Desktop Milestone Timeline Track Overlay */}
										{milestoneSpans.length > 0 && (
											<div
												class='jk-calendar-milestones-overlay'
												data-view={viewMode}
											>
												{milestoneSpans.map((span) => {
													const colSpan = span.endIndex - span.startIndex + 1
													const percent = Math.round(
														span.milestone.progress_percentage ?? 0,
													)

													return (
														<button
															key={span.milestone.id}
															type='button'
															onClick={(e) =>
																handleMilestoneClick(e, span.milestone.id)
															}
															class='jk-calendar-milestone-bar'
															data-closed={
																span.milestone.status === 'closed'
																	? 'true'
																	: undefined
															}
															style={{
																marginInlineStart: `${(span.startIndex / 7) * 100}%`,
																inlineSize: `${(colSpan / 7) * 100}%`,
															}}
															data-testid={`calendar-milestone-${span.milestone.id}`}
															title={tf('arial_milestone_progress', {
																title: span.milestone.title,
																percent,
															})}
														>
															<span class='jk-truncate'>
																{span.milestone.title}
															</span>
															<span class='jk-mono jk-shrink-0'>
																{percent}%
															</span>
														</button>
													)
												})}
											</div>
										)}

										{/* Day Cells (Monday to Sunday) */}
										{week.days.map((day: CalendarDayInfo) => {
											const scheduled = tasksByDate[day.dateKey] || []
											const hasOverflow = !isWeekView && scheduled.length > 3
											const visibleTasks = hasOverflow
												? scheduled.slice(0, 3)
												: scheduled
											const overflowCount = scheduled.length - 3
											const dayMs = milestonesByDate[day.dateKey] || []

											return (
												<div
													key={day.dateKey}
													id={`calendar-day-col-${day.dateKey}`}
													class='jk-calendar-day'
													data-view={viewMode}
													data-today={day.isToday ? 'true' : undefined}
													data-outside={
														!isWeekView && !day.isCurrentMonth
															? 'true'
															: undefined
													}
													data-testid={`calendar-day-${day.dateKey}`}
												>
													{/* Day Cell Header: Swiss grid bar with day box & always-visible Liquid Glass + */}
													<div
														class='jk-calendar-day-head'
														data-view={viewMode}
													>
														<div class='jk-calendar-day-head-left'>
															{isWeekView && (
																<span class='jk-calendar-mobile-day-label'>
																	{weekdayNames[day.dayOfWeekIndex]
																		?? weekdayNames[0]}
																	, {day.date.getDate()}{' '}
																	{monthName(
																		day.date.getMonth(),
																		'short',
																		locale,
																	)}
																</span>
															)}
															<button
																type='button'
																onClick={(e) => handleDayNumberClick(e, day)}
																class='jk-calendar-day-num jk-glass-cell'
																data-view={viewMode}
																data-today={day.isToday ? 'true' : undefined}
																title={t('view_week_tasks')}
																aria-label={tf('arial_view_week_tasks_date', {
																	date: day.dateKey,
																})}
															>
																{day.dayOfMonth}
															</button>
															{isWeekView && day.isToday && (
																<span
																	class='jk-badge jk-calendar-mobile-only jk-calendar-mobile-today'
																	data-size='xs'
																	data-variant='primary'
																>
																	{t('today')}
																</span>
															)}
														</div>

														<div class='jk-calendar-day-head-right'>
															{isWeekView && scheduled.length > 0 && (
																<span class='jk-calendar-mobile-count'>
																	{scheduled.length}
																</span>
															)}
															{canCreateTask && (
																<button
																	type='button'
																	onClick={(e) =>
																		handleAddTaskForDate(e, day.dateKey)
																	}
																	class='jk-calendar-add-btn jk-glass-cell'
																	data-view={viewMode}
																	title={t('add_task_date')}
																	aria-label={tf('arial_add_task_date', {
																		date: day.dateKey,
																	})}
																	data-testid={`calendar-add-task-${day.dateKey}`}
																>
																	<Plus class='jk-icon-xs' aria-hidden='true' />
																</button>
															)}
														</div>
													</div>

													{/* Mobile In-Column Milestone Bars (Week View) */}
													{isWeekView && dayMs.length > 0 && (
														<div class='jk-calendar-mobile-milestones'>
															{dayMs.map((m) => {
																const percent = Math.round(
																	m.progress_percentage ?? 0,
																)
																return (
																	<button
																		key={m.id}
																		type='button'
																		onClick={(e) =>
																			handleMilestoneClick(e, m.id)
																		}
																		class='jk-calendar-milestone-bar'
																		data-closed={
																			m.status === 'closed' ? 'true' : undefined
																		}
																		title={tf('arial_milestone_progress', {
																			title: m.title,
																			percent,
																		})}
																	>
																		<span class='jk-truncate'>{m.title}</span>
																		<span class='jk-mono jk-shrink-0'>
																			{percent}%
																		</span>
																	</button>
																)
															})}
														</div>
													)}

													{/* Spacer for desktop milestone bar overlay */}
													{milestoneSpans.length > 0 && (
														<div
															class='jk-calendar-milestone-spacer'
															data-view={viewMode}
															style={{
																blockSize: `${milestoneSpans.length * 24}px`,
															}}
														/>
													)}

													{/* Task Chips Container */}
													<div class='jk-calendar-tasks' data-view={viewMode}>
														{visibleTasks.map(
															({ task, isTargeted, isDone }) => {
																const colColor =
																	columnColorMap[task.status] || '#94a3b8'

																return (
																	<button
																		key={task.id}
																		type='button'
																		onClick={(e) => handleTaskClick(e, task.id)}
																		class='jk-calendar-task'
																		data-view={viewMode}
																		data-targeted={
																			isTargeted ? 'true' : 'false'
																		}
																		data-done={isDone ? 'true' : undefined}
																		data-testid={`calendar-task-${task.id}`}
																		title={tf('arial_task_status_title', {
																			title: task.title,
																			status: task.status,
																		})}
																	>
																		<span
																			class='jk-dot'
																			data-size={isWeekView ? undefined : 'sm'}
																			style={{ backgroundColor: colColor }}
																			aria-hidden='true'
																		/>
																		<span
																			class={
																				isWeekView
																					? 'jk-clamp-3'
																					: 'jk-truncate'
																			}
																		>
																			{task.title}
																		</span>
																	</button>
																)
															},
														)}

														{/* Empty State on Mobile Week View */}
														{isWeekView && scheduled.length === 0 && (
															<div class='jk-calendar-empty-mobile'>
																<span>{t('no_tasks_for_day')}</span>
															</div>
														)}

														{/* "+N more" button: navigates directly to weekly view */}
														{hasOverflow && (
															<div class='jk-calendar-more'>
																<button
																	type='button'
																	onClick={(e) => {
																		e.stopPropagation()
																		calendarCurrentDate.value = day.date
																		calendarViewMode.value = 'week'
																		navigateToCalendar({
																			period: formatYearWeek(day.date),
																		})
																	}}
																	class='jk-calendar-more-btn jk-glass-cell'
																	title={t('view_week_tasks')}
																	aria-label={tf('arial_more_tasks', {
																		count: overflowCount,
																	})}
																	data-testid={`calendar-more-tasks-${day.dateKey}`}
																>
																	+{overflowCount} {t('more')}
																</button>
															</div>
														)}
													</div>
												</div>
											)
										})}
									</div>
								</div>
							)
						})}
					</div>
				</div>
			</div>
		</main>
	)
}
