import { createMemo, Show } from 'solid-js'
import { navigateTo, navigateToCalendar } from '../../router'
import type { Milestone } from '../../schemas/models'
import {
	calendarCurrentDate,
	calendarViewMode,
	config,
	filteredTasks,
	filters,
	milestones,
	mode,
	setCalendarCurrentDate,
	setCalendarViewMode,
	setCreateTaskInitialTargetDate,
	setIsCreateTaskModalOpen,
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
	weekdayName,
} from '../../utils/date'
import { uiLocale } from '../../utils/i18n'
import { isDoneStatus } from '../../utils/status'
import { FilterBar } from '../common/FilterBar'
import { CalendarHeader } from './CalendarHeader'
import {
	CalendarMonthGrid,
	type MilestoneSpan,
	type ScheduledTaskEntry,
} from './CalendarMonthGrid'
import { CalendarWeekGrid } from './CalendarWeekGrid'

export function CalendarView() {
	const isWeekView = () => calendarViewMode() === 'week'
	const locale = createMemo(() => uiLocale())

	// Weekday names come from Intl in the project (or browser) locale
	const weekdayNames = createMemo(() => {
		const loc = locale()
		return Array.from({ length: 7 }, (_, i) => weekdayName(i, 'short', loc))
	})

	const periodTitle = createMemo(() => {
		const currentDate = calendarCurrentDate()
		const loc = locale()
		if (isWeekView()) {
			const { year: isoYear, week: isoWeek } = getISOWeek(currentDate)
			return formatWeekTitle(isoYear, isoWeek, loc)
		}
		return formatMonthYearTitle(
			currentDate.getFullYear(),
			currentDate.getMonth(),
			loc,
		)
	})

	// Calculate weeks and days based on viewMode
	const weeks = createMemo<CalendarWeekInfo[]>(() => {
		const currentDate = calendarCurrentDate()
		if (isWeekView()) {
			const { year: isoYear, week: isoWeek } = getISOWeek(currentDate)
			return [getWeekCalendar(isoYear, isoWeek)]
		}
		return getMonthCalendarWeeks(
			currentDate.getFullYear(),
			currentDate.getMonth(),
		)
	})

	// Map column id to color
	const columnColorMap = createMemo(() => {
		const map: Record<string, string> = {}
		for (const col of config().board.columns) {
			map[col.id] = col.color
		}
		return map
	})

	// Index tasks by scheduled date key
	const tasksByDate = createMemo(() => {
		const map: Record<string, ScheduledTaskEntry[]> = {}

		for (const task of filteredTasks()) {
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
	})

	// Calculate milestone spans per week row
	const weekMilestoneSpans = createMemo(() => {
		const activeMilestoneId = filters().selectedMilestone
		const allMilestones = milestones()

		return weeks().map((week) => {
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
	})

	// Map milestones to dates for mobile week view
	const milestonesByDate = createMemo(() => {
		const map: Record<string, Milestone[]> = {}
		if (!isWeekView()) return map
		const activeWeek = weeks()[0]
		if (!activeWeek) return map

		const activeMilestoneId = filters().selectedMilestone

		for (const m of milestones()) {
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

			for (const d of activeWeek.days) {
				if (d.dateKey >= startKey && d.dateKey <= endKey) {
					if (!map[d.dateKey]) map[d.dateKey] = []
					map[d.dateKey].push(m)
				}
			}
		}

		return map
	})

	// Same rule as the board column "+": creating needs the live daemon and a
	// creatable default state. Static exports and client mode have no backend.
	const canCreateTask = createMemo(() => {
		const boardCfg = config().board
		const creatableStates = boardCfg.creatable_states ?? ['backlog']
		return (
			mode() === 'live'
			&& (creatableStates.length === 0
				|| creatableStates.includes(boardCfg.default_create_state || 'backlog'))
		)
	})

	// Navigation actions
	function handlePrev() {
		const d = new Date(calendarCurrentDate())
		if (isWeekView()) {
			d.setDate(d.getDate() - 7)
			setCalendarCurrentDate(d)
			navigateToCalendar({ period: formatYearWeek(d) })
		} else {
			d.setMonth(d.getMonth() - 1)
			setCalendarCurrentDate(d)
			navigateToCalendar({ period: formatYearMonth(d) })
		}
	}

	function handleNext() {
		const d = new Date(calendarCurrentDate())
		if (isWeekView()) {
			d.setDate(d.getDate() + 7)
			setCalendarCurrentDate(d)
			navigateToCalendar({ period: formatYearWeek(d) })
		} else {
			d.setMonth(d.getMonth() + 1)
			setCalendarCurrentDate(d)
			navigateToCalendar({ period: formatYearMonth(d) })
		}
	}

	function handleToday() {
		const today = new Date()
		setCalendarCurrentDate(today)
		if (isWeekView()) {
			navigateToCalendar({ period: formatYearWeek(today) })
		} else {
			navigateToCalendar({ period: formatYearMonth(today) })
		}
	}

	function handleSwitchView(nextMode: 'month' | 'week') {
		const currentDate = calendarCurrentDate()
		setCalendarViewMode(nextMode)
		if (nextMode === 'week') {
			navigateToCalendar({ period: formatYearWeek(currentDate) })
		} else {
			navigateToCalendar({ period: formatYearMonth(currentDate) })
		}
	}

	function handleAddTaskForDate(e: MouseEvent, dateKey: string) {
		e.stopPropagation()
		if (!canCreateTask()) {
			return
		}
		setCreateTaskInitialTargetDate(`${dateKey}T09:00`)
		setIsCreateTaskModalOpen(true)
	}

	function openWeekForDay(e: MouseEvent, day: CalendarDayInfo) {
		e.stopPropagation()
		setCalendarCurrentDate(day.date)
		setCalendarViewMode('week')
		navigateToCalendar({ period: formatYearWeek(day.date) })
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
			<CalendarHeader
				periodTitle={periodTitle()}
				viewMode={calendarViewMode()}
				onPrev={handlePrev}
				onToday={handleToday}
				onNext={handleNext}
				onSwitchView={handleSwitchView}
			/>

			{/* FilterBar Integration */}
			<div class='jk-shrink-0'>
				<FilterBar />
			</div>

			{/* Calendar Grid Container */}
			<div class='jk-calendar-stage'>
				<Show
					when={isWeekView() ? weeks()[0] : undefined}
					fallback={
						<CalendarMonthGrid
							weeks={weeks()}
							weekdayNames={weekdayNames()}
							tasksByDate={tasksByDate()}
							weekMilestoneSpans={weekMilestoneSpans()}
							columnColorMap={columnColorMap()}
							canCreateTask={canCreateTask()}
							onDayNumberClick={openWeekForDay}
							onAddTaskForDate={handleAddTaskForDate}
							onTaskClick={handleTaskClick}
							onMilestoneClick={handleMilestoneClick}
							onMoreTasksClick={openWeekForDay}
						/>
					}
				>
					{(activeWeek) => (
						<CalendarWeekGrid
							week={activeWeek()}
							currentDate={calendarCurrentDate()}
							weekdayNames={weekdayNames()}
							locale={locale()}
							tasksByDate={tasksByDate()}
							milestoneSpans={weekMilestoneSpans()[0] || []}
							milestonesByDate={milestonesByDate()}
							columnColorMap={columnColorMap()}
							canCreateTask={canCreateTask()}
							onAddTaskForDate={handleAddTaskForDate}
							onTaskClick={handleTaskClick}
							onMilestoneClick={handleMilestoneClick}
						/>
					)}
				</Show>
			</div>
		</main>
	)
}
