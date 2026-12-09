import { RotateCcw } from 'lucide-preact'
import {
	allTags,
	columnSortModes,
	config,
	configuredPriorities,
	filteredTasks,
	filters,
	resetFilters,
	tasks,
	togglePriorityFilter,
	toggleStateFilter,
	toggleTagFilter,
} from '../../state/store'
import { t, tf } from '../../utils/i18n'
import { TagBadge } from './Badge'

interface FilterBarProps {
	showTaskCount?: boolean
}

export function FilterBar({ showTaskCount = true }: FilterBarProps) {
	const currentFilters = filters.value
	const tagList = allTags.value
	const priorities = configuredPriorities.value
	const columns = config.value.board.columns
	const hasColumnSorts = Object.values(columnSortModes.value).some(
		(m) => m !== 'default',
	)

	const hasActiveFilters =
		currentFilters.searchQuery !== ''
		|| currentFilters.selectedTags.length > 0
		|| currentFilters.selectedMilestone !== null
		|| currentFilters.selectedPriorities.length > 0
		|| currentFilters.selectedStates.length > 0
		|| hasColumnSorts

	return (
		<aside class='jk-filterbar' aria-label={t('arial_filter_tasks')}>
			<div class='jk-filterbar-scroll no-scrollbar'>
				{/* Always-visible opaque sticky Reset cell on the far left */}
				<button
					type='button'
					onClick={resetFilters}
					disabled={!hasActiveFilters}
					class='jk-filter-reset jk-glass-cell'
					title={t('arial_reset_all_filters')}
					aria-label={t('arial_reset_all_filters')}
					data-testid='filter-reset-button'
				>
					<RotateCcw class='jk-filter-reset-icon' aria-hidden='true' />
					<span class='jk-filter-reset-label'>{t('reset')}</span>
				</button>

				<div class='jk-filterbar-controls'>
					{/* 1. Table / State filters: max-size color orb + colored Reeded Glass */}
					{columns.length > 0 && (
						<fieldset
							class='jk-filter-group'
							aria-label={t('arial_filter_by_state')}
						>
							{columns.map((col) => {
								const isSelected = currentFilters.selectedStates.includes(
									col.id,
								)
								const color = col.color

								return (
									<button
										key={col.id}
										type='button'
										onClick={() => toggleStateFilter(col.id)}
										class='jk-filter-btn jk-state-btn jk-glass-cell'
										data-kind='state'
										data-glass-color={color || undefined}
										style={
											color
												? ({ '--glass-color': color } as Record<string, string>)
												: undefined
										}
										aria-pressed={isSelected}
										aria-label={tf('arial_filter_state', { name: col.name })}
										data-testid={`filter-state-${col.id}`}
									>
										{color && (
											<span
												class='jk-state-orb'
												style={{ backgroundColor: color }}
												aria-hidden='true'
											/>
										)}
										<span>{col.name}</span>
									</button>
								)
							})}
						</fieldset>
					)}

					{/* 2. Priority filters: ALL CAPS 3-char fixed-width monospace cells */}
					<fieldset
						class='jk-filter-group'
						aria-label={t('arial_filter_by_priority')}
					>
						{priorities.map((p) => {
							const isSelected = currentFilters.selectedPriorities.includes(
								p.id,
							)
							const color = p.color

							return (
								<button
									key={p.id}
									type='button'
									onClick={() => togglePriorityFilter(p.id)}
									class='jk-filter-btn jk-glass-cell'
									data-kind='priority'
									data-glass-color={color || undefined}
									style={
										color
											? ({ '--glass-color': color } as Record<string, string>)
											: undefined
									}
									aria-pressed={isSelected}
									aria-label={tf('arial_filter_priority', { name: p.name })}
								>
									{p.name.slice(0, 3)}
								</button>
							)
						})}
					</fieldset>

					{/* 3. Tag filters: lowercase flush hairline cells */}
					{tagList.length > 0 && (
						<fieldset
							class='jk-filter-group'
							aria-label={t('arial_filter_by_tags')}
						>
							{tagList.map((tag) => (
								<TagBadge
									key={tag}
									tag={tag}
									variant='cell'
									selected={currentFilters.selectedTags.includes(tag)}
									onClick={() => toggleTagFilter(tag)}
								/>
							))}
						</fieldset>
					)}
				</div>

				{/* Right-aligned task counter (shown on Calendar; moved to QuickNav on Board) */}
				{showTaskCount && (
					<div class='jk-task-counter-cell'>
						{filteredTasks.value.length} / {tasks.value.length}
						<span class='jk-task-counter-unit'> {t('tasks')}</span>
					</div>
				)}
			</div>
		</aside>
	)
}
