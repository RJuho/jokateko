import { Match, onSettled, Switch } from 'solid-js'
import { KanbanBoard } from './components/board/KanbanBoard'
import { MilestoneCards } from './components/board/MilestoneCards'
import { CalendarView } from './components/calendar/CalendarView'
import { FilterBar } from './components/common/FilterBar'
import { Header } from './components/common/Header'
import { ValidationBanner } from './components/common/ValidationBanner'
import { GlossaryView } from './components/glossary/GlossaryView'
import { AboutModal } from './components/modal/AboutModal'
import { ColumnDetailModal } from './components/modal/ColumnDetailModal'
import { CreateTaskModal } from './components/modal/CreateTaskModal'
import { TaskDetailModal } from './components/modal/TaskDetailModal'
import { TaskEditModal } from './components/modal/TaskEditModal'
import { StrategiesView } from './components/strategies/StrategiesView'
import { initRouter } from './router'
import { bootstrap } from './state/bootstrap'
import { startSSE, stopSSE } from './state/sse'
import {
	activeTab,
	fetchLiveBoard,
	fetchLiveEntities,
	initFromSnapshot,
	setMode,
	setValidationWarnings,
} from './state/store'
import { initReededGlassEngine } from './utils/reededGlass'

export function App() {
	onSettled(() => {
		const cleanupGlass = initReededGlassEngine()
		const cleanupRouter = initRouter()
		const res = bootstrap()
		if (res.mode === 'client') {
			if (res.snapshot) {
				initFromSnapshot(res.snapshot, res.warnings, 'client')
			} else if (res.warnings.length > 0) {
				setValidationWarnings(res.warnings)
			}
		} else if (res.mode === 'static') {
			if (res.snapshot) {
				initFromSnapshot(res.snapshot, res.warnings, 'static')
			} else {
				setMode('static')
				setValidationWarnings(res.warnings)
			}
		} else if (res.mode === 'live') {
			setMode('live')
			fetchLiveBoard()
			fetchLiveEntities()
			startSSE()
		}

		return () => {
			cleanupGlass()
			cleanupRouter()
			stopSSE()
		}
	})

	return (
		<div class='jk-shell'>
			{/* Application Header */}
			<Header />

			{/* Main Content Area: Fits fixed screen height without double body scrollbars */}
			<div class='jk-shell-main'>
				<div class='jk-banner-slot'>
					<ValidationBanner />
				</div>

				<Switch>
					<Match when={activeTab() === 'board'}>
						<div class='jk-shell-main'>
							<div class='jk-shrink-0'>
								<MilestoneCards />
							</div>
							<div class='jk-shrink-0'>
								<FilterBar showTaskCount={false} />
							</div>
							<KanbanBoard />
						</div>
					</Match>

					<Match when={activeTab() === 'calendar'}>
						<div class='jk-shell-main'>
							<CalendarView />
						</div>
					</Match>

					<Match when={activeTab() === 'strategies'}>
						<div class='jk-shell-scroll'>
							<StrategiesView />
						</div>
					</Match>

					<Match when={activeTab() === 'glossary'}>
						<div class='jk-shell-scroll'>
							<GlossaryView />
						</div>
					</Match>
				</Switch>
			</div>

			{/* Interactive Modals */}
			<TaskDetailModal />
			<TaskEditModal />
			<CreateTaskModal />
			<AboutModal />
			<ColumnDetailModal />
		</div>
	)
}
