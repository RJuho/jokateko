import { ChevronLeft, ChevronRight } from '@lucide/solid'
import { t } from '../../utils/i18n'

export interface CalendarHeaderProps {
	periodTitle: string
	viewMode: 'month' | 'week'
	onPrev: () => void
	onToday: () => void
	onNext: () => void
	onSwitchView: (mode: 'month' | 'week') => void
}

export function CalendarHeader(props: CalendarHeaderProps) {
	return (
		<section class='jk-calendar-toolbar' aria-label={t('arial_calendar_nav')}>
			<div class='jk-calendar-nav-group'>
				<button
					type='button'
					onClick={() => props.onPrev()}
					class='jk-calendar-nav-btn jk-glass-cell'
					data-shape='square'
					aria-label={t('arial_prev_month')}
					data-testid='calendar-prev-button'
				>
					<ChevronLeft class='jk-icon-md' aria-hidden='true' />
				</button>
				<button
					type='button'
					onClick={() => props.onToday()}
					class='jk-calendar-nav-btn jk-glass-cell'
					aria-label={t('arial_today_btn')}
					data-testid='calendar-today-button'
				>
					{t('today')}
				</button>
				<button
					type='button'
					onClick={() => props.onNext()}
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
					{props.periodTitle}
				</h2>
			</div>

			<div class='jk-calendar-view-group'>
				<button
					type='button'
					onClick={() => props.onSwitchView('month')}
					class='jk-calendar-nav-btn jk-glass-cell'
					aria-pressed={props.viewMode === 'month' ? 'true' : 'false'}
					aria-label={t('arial_month_view')}
					data-testid='calendar-view-month'
				>
					{t('month')}
				</button>
				<button
					type='button'
					onClick={() => props.onSwitchView('week')}
					class='jk-calendar-nav-btn jk-glass-cell'
					aria-pressed={props.viewMode === 'week' ? 'true' : 'false'}
					aria-label={t('arial_week_view')}
					data-testid='calendar-view-week'
				>
					{t('week')}
				</button>
			</div>
		</section>
	)
}
