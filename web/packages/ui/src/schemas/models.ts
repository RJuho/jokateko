import * as v from 'valibot'

export const PrioritySchema = v.string()

export const MilestoneStatusSchema = v.picklist(['open', 'closed'])

export const TierSchema = v.union([v.number(), v.string()])

export const MediaKindSchema = v.picklist(['image', 'video'])

export const VideoPlayTypeSchema = v.picklist(['normal', 'autoplay-loop'])

export const MediaDescriptorSchema = v.object({
	id: v.string(),
	kind: MediaKindSchema,
	mime: v.string(),
	filename: v.string(),
	size: v.number(),
	sha256: v.string(),
	alt: v.string(),
	play_type: v.optional(VideoPlayTypeSchema),
	source_path: v.optional(v.string()),
	available: v.optional(v.boolean(), false),
})

export const DecisionStatusSchema = v.picklist([
	'pending',
	'answered',
	'resolved',
	'dismissed',
])

export const SelectionModeSchema = v.picklist(['none', 'single', 'multi'])

export const DecisionOptionSchema = v.object({
	id: v.string(),
	label: v.string(),
	recommended: v.optional(v.boolean()),
	current: v.optional(v.boolean()),
	description: v.optional(v.string()),
	description_html: v.optional(v.string()),
	media: v.optional(v.array(MediaDescriptorSchema)),
})

export const DecisionSchema = v.object({
	id: v.string(),
	title: v.string(),
	status: v.optional(DecisionStatusSchema, 'pending'),
	priority: v.optional(PrioritySchema, 'medium'),
	summary: v.optional(v.string(), ''),
	selection_mode: v.optional(SelectionModeSchema, 'none'),
	asked_by: v.optional(v.string()),
	answered_by: v.optional(v.string()),
	selected_options: v.optional(v.array(v.string())),
	options: v.optional(v.array(DecisionOptionSchema)),
	tasks: v.optional(v.array(v.string())),
	milestones: v.optional(v.array(v.string())),
	strategies: v.optional(v.array(v.string())),
	glossary: v.optional(v.array(v.string())),
	decisions: v.optional(v.array(v.string())),
	linked_by_decisions: v.optional(v.array(v.string())),
	tags: v.optional(v.array(v.string()), []),
	question_media: v.optional(v.array(MediaDescriptorSchema)),
	question: v.optional(v.string()),
	question_html: v.optional(v.string()),
	answer: v.optional(v.string()),
	answer_html: v.optional(v.string()),
	file_path: v.optional(v.string()),
	mod_time: v.optional(v.string()),
	created_at: v.optional(v.string()),
	changed_at: v.optional(v.string()),
	answered_at: v.optional(v.string()),
	resolved_at: v.optional(v.string()),
})

export const ColumnSchema = v.object({
	id: v.string(),
	name: v.string(),
	color: v.string(),
	handled_by: v.optional(v.string()),
	instructions: v.optional(v.string()),
	sort_by: v.optional(v.string()),
	sort_direction: v.optional(v.string()),
})

export const TaskSchema = v.object({
	id: v.string(),
	title: v.string(),
	status: v.string(),
	priority: v.optional(PrioritySchema, 'medium'),
	milestone: v.optional(v.nullish(v.string())),
	tags: v.optional(v.array(v.string()), []),
	summary: v.optional(v.string(), ''),
	dependencies: v.optional(v.array(v.string()), []),
	body: v.optional(v.string(), ''),
	body_html: v.optional(v.string()),
	total_criteria: v.optional(v.number(), 0),
	completed_criteria: v.optional(v.number(), 0),
	file_path: v.optional(v.string()),
	mod_time: v.optional(v.string()),
	created_at: v.optional(v.string()),
	changed_at: v.optional(v.string()),
	target_at: v.optional(v.string()),
})

export const MilestoneSchema = v.object({
	id: v.string(),
	title: v.string(),
	status: v.optional(MilestoneStatusSchema, 'open'),
	is_archived: v.optional(v.boolean(), false),
	target_date: v.optional(v.nullish(v.string())),
	target_start_at: v.optional(v.string()),
	target_end_at: v.optional(v.string()),
	target_timeframe: v.optional(v.string()),
	tags: v.optional(v.array(v.string()), []),
	summary: v.optional(v.string(), ''),
	body: v.optional(v.string(), ''),
	body_html: v.optional(v.string()),
	total_tasks: v.optional(v.number(), 0),
	completed_tasks: v.optional(v.number(), 0),
	progress_percentage: v.optional(v.number(), 0),
	file_path: v.optional(v.string()),
	mod_time: v.optional(v.string()),
})

export const StrategySchema = v.object({
	id: v.string(),
	title: v.string(),
	tier: TierSchema,
	tags: v.optional(v.array(v.string()), []),
	summary: v.optional(v.string(), ''),
	body: v.optional(v.string(), ''),
	body_html: v.optional(v.string()),
	file_path: v.optional(v.string()),
	mod_time: v.optional(v.string()),
})

export const GlossaryTermSchema = v.object({
	id: v.string(),
	title: v.string(),
	tags: v.optional(v.array(v.string()), []),
	summary: v.optional(v.string(), ''),
	body: v.optional(v.string(), ''),
	body_html: v.optional(v.string()),
	file_path: v.optional(v.string()),
	mod_time: v.optional(v.string()),
})

export const ProjectConfigSchema = v.object({
	name: v.string(),
	description: v.optional(v.string(), ''),
	locale: v.optional(v.string()),
})

export const BoardConfigSchema = v.object({
	columns: v.array(ColumnSchema),
	editable_states: v.optional(v.array(v.string())),
	creatable_states: v.optional(v.array(v.string())),
	default_create_state: v.optional(v.string()),
})

export const TagsConfigSchema = v.object({
	allowed: v.optional(v.array(v.string()), []),
	enforce_allowed: v.optional(v.boolean(), false),
})

export const BuildConfigSchema = v.object({
	time: v.optional(v.string(), ''),
	branch: v.optional(v.string(), ''),
	commit: v.optional(v.string(), ''),
	version: v.optional(v.string(), ''),
	go_version: v.optional(v.string()),
	platform: v.optional(v.string()),
})

export const PriorityConfigSchema = v.object({
	id: v.string(),
	name: v.string(),
	color: v.optional(v.string(), ''),
})

export const TierConfigSchema = v.object({
	id: v.string(),
	name: v.string(),
	title: v.string(),
	summary: v.string(),
	color: v.optional(v.string(), ''),
})

export const TranslationsConfigSchema = v.record(v.string(), v.string())

export const MCPConfigSchema = v.object({
	instructions: v.optional(v.string()),
})

export const SnapshotConfigSchema = v.object({
	project: ProjectConfigSchema,
	board: BoardConfigSchema,
	priorities: v.optional(v.array(PriorityConfigSchema)),
	tiers: v.optional(v.array(TierConfigSchema)),
	tags: v.optional(TagsConfigSchema),
	build: v.optional(BuildConfigSchema),
	translations: v.optional(TranslationsConfigSchema),
	mcp: v.optional(MCPConfigSchema),
})

export const SnapshotSchema = v.object({
	config: SnapshotConfigSchema,
	tasks: v.array(TaskSchema),
	milestones: v.array(MilestoneSchema),
	strategies: v.array(StrategySchema),
	glossary: v.array(GlossaryTermSchema),
	decisions: v.optional(v.array(DecisionSchema), []),
})

export const ColumnStateSchema = v.object({
	id: v.string(),
	name: v.string(),
	color: v.string(),
	handled_by: v.optional(v.string()),
	instructions: v.optional(v.string()),
	sort_by: v.optional(v.string()),
	sort_direction: v.optional(v.string()),
	tasks: v.array(TaskSchema),
	count: v.number(),
})

export const BoardStateSchema = v.object({
	project_name: v.string(),
	columns: v.array(ColumnStateSchema),
	editable_states: v.optional(v.array(v.string())),
	creatable_states: v.optional(v.array(v.string())),
	default_create_state: v.optional(v.string()),
	mcp_instructions: v.optional(v.string()),
	locale: v.optional(v.string()),
	translations: v.optional(TranslationsConfigSchema),
})

// Automatically inferred TypeScript types (Single source of truth)
export type Priority = v.InferOutput<typeof PrioritySchema>
export type PriorityConfig = v.InferOutput<typeof PriorityConfigSchema>
export type TierConfig = v.InferOutput<typeof TierConfigSchema>
export type MilestoneStatus = v.InferOutput<typeof MilestoneStatusSchema>
export type Tier = v.InferOutput<typeof TierSchema>
export type MediaKind = v.InferOutput<typeof MediaKindSchema>
export type VideoPlayType = v.InferOutput<typeof VideoPlayTypeSchema>
export type MediaDescriptor = v.InferOutput<typeof MediaDescriptorSchema>
export type DecisionStatus = v.InferOutput<typeof DecisionStatusSchema>
export type SelectionMode = v.InferOutput<typeof SelectionModeSchema>
export type DecisionOption = v.InferOutput<typeof DecisionOptionSchema>
export type Decision = v.InferOutput<typeof DecisionSchema>
export type DecisionInput = v.InferInput<typeof DecisionSchema>
export type Column = v.InferOutput<typeof ColumnSchema>
export type Task = v.InferOutput<typeof TaskSchema>
export type Milestone = v.InferOutput<typeof MilestoneSchema>
export type Strategy = v.InferOutput<typeof StrategySchema>
export type GlossaryTerm = v.InferOutput<typeof GlossaryTermSchema>
export type ColumnState = v.InferOutput<typeof ColumnStateSchema>
export type BoardState = v.InferOutput<typeof BoardStateSchema>
export type SnapshotConfig = v.InferOutput<typeof SnapshotConfigSchema>
export type BuildConfig = v.InferOutput<typeof BuildConfigSchema>
export type Snapshot = v.InferOutput<typeof SnapshotSchema>
export type TaskInput = v.InferInput<typeof TaskSchema>
export type SnapshotInput = v.InferInput<typeof SnapshotSchema>
