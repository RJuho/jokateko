import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	extractDateKey,
	formatDateKey,
	formatMonthYearTitle,
	formatWeekTitle,
	formatYearMonth,
	formatYearWeek,
	getDateFromISOWeek,
	getISOWeek,
	getMonthCalendarWeeks,
	getWeekCalendar,
	monthName,
	parseYearMonth,
	parseYearWeek,
	weekdayName,
} from './date'

describe('Calendar Date Utilities', () => {
	it('formats date key and extracts date key correctly', () => {
		const d = new Date(2026, 8, 6) // Sep 6, 2026
		assert.equal(formatDateKey(d), '2026-09-06')
		assert.equal(extractDateKey('2026-09-06T12:00:00Z'), '2026-09-06')
		assert.equal(extractDateKey('2026-09-06'), '2026-09-06')
		assert.equal(extractDateKey(''), null)
		assert.equal(extractDateKey(null), null)
		assert.equal(extractDateKey('invalid'), null)
	})

	it('formats and parses year-month string', () => {
		const d = new Date(2026, 8, 1)
		assert.equal(formatYearMonth(d), '2026-09')
		assert.deepEqual(parseYearMonth('2026-09'), { year: 2026, month: 8 })
		assert.equal(parseYearMonth('2026-13'), null)
		assert.equal(parseYearMonth('invalid'), null)
	})

	it('computes ISO week numbers accurately', () => {
		// Sep 6, 2026 is Sunday of week 36
		const d = new Date(2026, 8, 6)
		const iso = getISOWeek(d)
		assert.equal(iso.year, 2026)
		assert.equal(iso.week, 36)
		assert.equal(formatYearWeek(d), '2026-W36')
		assert.deepEqual(parseYearWeek('2026-W36'), { year: 2026, week: 36 })
	})

	it('derives Monday date from ISO week', () => {
		const mon = getDateFromISOWeek(2026, 36)
		assert.equal(formatDateKey(mon), '2026-08-31')
	})

	it('generates full monthly calendar grid spanning Monday to Sunday', () => {
		// Sep 2026 starts on Tuesday Sep 1, ends on Wednesday Sep 30
		const weeks = getMonthCalendarWeeks(2026, 8)
		assert.ok(weeks.length >= 5)

		// First day of first week must be Monday Aug 31
		assert.equal(weeks[0].days[0].dateKey, '2026-08-31')
		assert.equal(weeks[0].days[0].isCurrentMonth, false)
		assert.equal(weeks[0].days[0].dayOfWeekIndex, 0) // Monday

		// Second day of first week is Sep 1
		assert.equal(weeks[0].days[1].dateKey, '2026-09-01')
		assert.equal(weeks[0].days[1].isCurrentMonth, true)

		// Last day of last week must be Sunday
		const lastWeek = weeks[weeks.length - 1]
		assert.equal(lastWeek.days[6].dayOfWeekIndex, 6) // Sunday
	})

	it('generates 7-day week calendar', () => {
		const week = getWeekCalendar(2026, 36)
		assert.equal(week.weekNumber, 36)
		assert.equal(week.days.length, 7)
		assert.equal(week.days[0].dateKey, '2026-08-31')
		assert.equal(week.days[6].dateKey, '2026-09-06')
	})

	it('formats week title with week number, month and year without W prefix', () => {
		assert.equal(formatWeekTitle(2026, 36, 'en-US'), '36 · Sep 2026')
		assert.equal(formatWeekTitle(2026, 36, 'fi-FI'), '36 · syys 2026')
	})

	it('formats month title in the given locale', () => {
		assert.equal(formatMonthYearTitle(2026, 8, 'en-US'), 'September 2026')
		assert.equal(formatMonthYearTitle(2026, 8, 'fi-FI'), 'syyskuu 2026')
	})
})

describe('Intl weekday and month names', () => {
	it('returns weekdays Monday first, keeping the locale capitalisation', () => {
		const en = Array.from({ length: 7 }, (_, i) =>
			weekdayName(i, 'short', 'en-US'),
		)
		assert.deepEqual(en, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
		assert.equal(weekdayName(0, 'short', 'fi-FI'), 'ma')
		assert.equal(weekdayName(6, 'long', 'fi-FI'), 'sunnuntai')
		assert.equal(weekdayName(0, 'long', 'en-US'), 'Monday')
	})

	it('returns stand-alone month names', () => {
		assert.equal(monthName(0, 'long', 'en-US'), 'January')
		assert.equal(monthName(11, 'short', 'en-US'), 'Dec')
		assert.equal(monthName(8, 'long', 'fi-FI'), 'syyskuu')
		assert.equal(monthName(8, 'short', 'fi-FI'), 'syys')
	})

	it('uses the browser locale when locale is undefined', () => {
		const browser = new Intl.DateTimeFormat(undefined, {
			month: 'long',
		}).format(new Date(2024, 2, 1))
		assert.equal(monthName(2), browser)
	})
})
