import { RotateCcw } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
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

export function FilterBar(props: FilterBarProps) {
	const hasActiveFilters = createMemo(() => {
		const currentFilters = filters()
		const hasColumnSorts = Object.values(columnSortModes()).some(
			(m) => m !== 'default',
		)
		return (
			currentFilters.searchQuery !== ''
			|| currentFilters.selectedTags.length > 0
			|| currentFilters.selectedMilestone !== null
			|| currentFilters.selectedPriorities.length > 0
			|| currentFilters.selectedStates.length > 0
			|| hasColumnSorts
		)
	})

	return (
		<aside class='jk-filterbar' aria-label={t('arial_filter_tasks')}>
			<div class='jk-filterbar-scroll no-scrollbar'>
				{/* Always-visible opaque sticky Reset cell on the far left */}
				<button
					type='button'
					onClick={() => resetFilters()}
					disabled={!hasActiveFilters()}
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
					<Show when={config().board.columns.length > 0}>
						<fieldset
							class='jk-filter-group'
							aria-label={t('arial_filter_by_state')}
						>
							<For each={config().board.columns}>
								{(col) => (
									<button
										type='button'
										onClick={() => toggleStateFilter(col.id)}
										class='jk-filter-btn jk-state-btn jk-glass-cell'
										data-kind='state'
										data-glass-color={col.color || undefined}
										style={
											col.color ? { '--glass-color': col.color } : undefined
										}
										aria-pressed={
											filters().selectedStates.includes(col.id)
												? 'true'
												: 'false'
										}
										aria-label={tf('arial_filter_state', { name: col.name })}
										data-testid={`filter-state-${col.id}`}
									>
										<Show when={col.color}>
											{(color) => (
												<span
													class='jk-state-orb'
													style={{ 'background-color': color() }}
													aria-hidden='true'
												/>
											)}
										</Show>
										<span>{col.name}</span>
									</button>
								)}
							</For>
						</fieldset>
					</Show>

					{/* 2. Priority filters: ALL CAPS 3-char fixed-width monospace cells */}
					<fieldset
						class='jk-filter-group'
						aria-label={t('arial_filter_by_priority')}
					>
						<For each={configuredPriorities()}>
							{(p) => (
								<button
									type='button'
									onClick={() => togglePriorityFilter(p.id)}
									class='jk-filter-btn jk-glass-cell'
									data-kind='priority'
									data-glass-color={p.color || undefined}
									style={p.color ? { '--glass-color': p.color } : undefined}
									aria-pressed={
										filters().selectedPriorities.includes(p.id)
											? 'true'
											: 'false'
									}
									title={tf('arial_filter_priority', { name: p.name })}
								>
									{p.name.slice(0, 3)}
									<span class='jk-sr-only'>
										{' '}
										— {tf('arial_filter_priority', { name: p.name })}
									</span>
								</button>
							)}
						</For>
					</fieldset>

					{/* 3. Tag filters: lowercase flush hairline cells */}
					<Show when={allTags().length > 0}>
						<fieldset
							class='jk-filter-group'
							aria-label={t('arial_filter_by_tags')}
						>
							<For each={allTags()}>
								{(tag) => (
									<TagBadge
										tag={tag}
										variant='cell'
										selected={filters().selectedTags.includes(tag)}
										onClick={() => toggleTagFilter(tag)}
									/>
								)}
							</For>
						</fieldset>
					</Show>
				</div>

				{/* Right-aligned task counter (shown on Calendar; moved to QuickNav on Board) */}
				<Show when={props.showTaskCount ?? true}>
					<div class='jk-task-counter-cell'>
						{filteredTasks().length} / {tasks().length}
						<span class='jk-task-counter-unit'> {t('tasks')}</span>
					</div>
				</Show>
			</div>
		</aside>
	)
}
