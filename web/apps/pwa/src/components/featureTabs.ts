export type FeatureTabId =
	'tasks' | 'calendar' | 'decisions' | 'strategies' | 'glossary'

export type TabOrientation = 'vertical' | 'horizontal'

export interface FeatureHighlight {
	readonly title: string
	readonly detail: string
}

export interface FeatureTabItem {
	readonly id: FeatureTabId
	readonly label: string
	readonly pathHint: string
	readonly headline: string
	readonly summary: string
	readonly highlights: readonly FeatureHighlight[]
}

export const FEATURE_TABS: readonly FeatureTabItem[] = [
	{
		id: 'tasks',
		label: 'Tasks',
		pathHint: '.jokateko/tasks/*.md',
		headline: 'Markdown tasks shared with AI agents',
		summary:
			'Store every task as a Markdown file with TOML frontmatter in .jokateko/tasks/. Humans and AI agents share atomic service-layer writes through the Web UI and MCP.',
		highlights: [
			{
				title: 'Kanban & drag-and-drop',
				detail:
					'Move cards across status columns with live SSE updates and instant local persistence.',
			},
			{
				title: 'Checklist criteria',
				detail:
					'Track acceptance criteria inside Markdown task bodies and toggle items in place.',
			},
			{
				title: 'Dependency DAG checks',
				detail:
					'Link blocking tasks with automatic cycle detection before any write commits.',
			},
			{
				title: 'Notes & MCP writes',
				detail:
					'Append timestamped notes and let AI agents update tasks safely over MCP tools.',
			},
		],
	},
	{
		id: 'calendar',
		label: 'Calendar',
		pathHint: 'target_at & milestones',
		headline: 'Full-screen Month and ISO-Week planning',
		summary:
			'Schedule work across Month and ISO-Week views driven by target_at dates and milestone timeframes.',
		highlights: [
			{
				title: 'Month & ISO-Week grids',
				detail:
					'Switch between monthly roadmaps and focused ISO-Week timelines at full viewport height.',
			},
			{
				title: 'Target date placement',
				detail:
					'Display tasks automatically from their target_at frontmatter timestamps.',
			},
			{
				title: 'Milestone timeframes',
				detail:
					'Overlay active milestone date ranges next to scheduled delivery tasks.',
			},
			{
				title: 'Direct day creation',
				detail:
					'Create a new task directly on any day cell with its target date pre-filled.',
			},
		],
	},
	{
		id: 'decisions',
		label: 'Decisions',
		pathHint: '.jokateko/decisions/*.md',
		headline: 'Async human-in-the-loop agent questions',
		summary:
			'Receive single-select or multi-select questions from AI agents via MCP, inspect specs and local media, and send structured answers back asynchronously.',
		highlights: [
			{
				title: 'Single & multi-select prompts',
				detail:
					'Choose one or more structured options and attach notes for the waiting agent.',
			},
			{
				title: 'Markdown & Mermaid diagrams',
				detail:
					'Review rich Markdown context and rendered Mermaid diagrams inline without leaving the board.',
			},
			{
				title: 'Local images & Range video',
				detail:
					'Inspect read-only local screenshots and HTTP Range video clips inside each decision.',
			},
			{
				title: 'Cross-links & unread notices',
				detail:
					'Jump to linked tasks or strategies and spot waiting questions through ambient unread notices.',
			},
		],
	},
	{
		id: 'strategies',
		label: 'Strategies',
		pathHint: '.jokateko/strategies/*.md',
		headline: 'Tiered architecture with progressive disclosure',
		summary:
			'Organize engineering guidelines into Tiers 1 to 3 so humans and AI agents load core invariants first without wasting context.',
		highlights: [
			{
				title: 'Tiers 1 to 3 hierarchy',
				detail:
					'Separate system-wide invariants from subsystem designs and detailed rules.',
			},
			{
				title: 'Focused context loading',
				detail:
					'Let AI agents read only the tier and domain strategies required for the active task.',
			},
			{
				title: 'Tier & tag filtering',
				detail:
					'Filter repository specifications by tier, tag, or full-text search in one view.',
			},
			{
				title: 'Linked design intent',
				detail:
					'Reference strategies from tasks and decisions to keep implementation aligned.',
			},
		],
	},
	{
		id: 'glossary',
		label: 'Glossary',
		pathHint: '.jokateko/glossary/*.md',
		headline: 'Shared domain dictionary with FTS5 search',
		summary:
			'Maintain one domain terminology dictionary in Markdown, indexed with SQLite FTS5 search and exposed to AI agents via lookup_glossary.',
		highlights: [
			{
				title: 'Canonical terminology',
				detail:
					'Define product and engineering terms once so docs, code, and prompts stay consistent.',
			},
			{
				title: 'SQLite FTS5 search',
				detail:
					'Find terms and definitions instantly through full-text search across the workspace.',
			},
			{
				title: 'MCP lookup_glossary',
				detail:
					'Give AI agents deterministic term lookups on demand without repeating definitions.',
			},
			{
				title: 'Git-tracked Markdown',
				detail:
					'Review terminology updates in pull requests alongside the code they describe.',
			},
		],
	},
] as const

/**
 * Resolves the next focused/selected tab index for WAI-ARIA tablist keyboard
 * navigation, honoring vertical vs. horizontal orientation plus Home/End.
 */
export function resolveNextTabIndex(
	currentIndex: number,
	key: string,
	count: number,
	orientation: TabOrientation,
): number | null {
	if (count <= 0) return null
	const clamped = ((currentIndex % count) + count) % count

	if (key === 'Home') return 0
	if (key === 'End') return count - 1

	if (orientation === 'vertical') {
		if (key === 'ArrowDown') return (clamped + 1) % count
		if (key === 'ArrowUp') return (clamped - 1 + count) % count
		return null
	}

	if (key === 'ArrowRight') return (clamped + 1) % count
	if (key === 'ArrowLeft') return (clamped - 1 + count) % count
	return null
}
