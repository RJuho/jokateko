import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as v from 'valibot'
import {
	BoardStateSchema,
	DecisionSchema,
	MediaDescriptorSchema,
	type SnapshotInput,
	SnapshotSchema,
	TaskSchema,
} from './models'

describe('Valibot Models', () => {
	it('validates a complete task and applies defaults', () => {
		const rawTask = {
			id: '260901-test-task',
			title: 'Test Task',
			status: 'in_progress',
			summary: 'A test summary',
		}

		const result = v.safeParse(TaskSchema, rawTask)
		assert.equal(result.success, true)
		if (result.success) {
			assert.equal(result.output.priority, 'medium')
			assert.deepEqual(result.output.tags, [])
			assert.deepEqual(result.output.dependencies, [])
			assert.equal(result.output.total_criteria, 0)
		}
	})

	it('fails validation on non-string priority', () => {
		const rawTask = {
			id: 'task-bad',
			title: 'Bad Task',
			status: 'backlog',
			priority: 12345, // invalid type
		}

		const result = v.safeParse(TaskSchema, rawTask)
		assert.equal(result.success, false)
	})

	it('validates custom priority strings', () => {
		const rawTask = {
			id: 'task-custom',
			title: 'Custom Priority Task',
			status: 'backlog',
			priority: 'ultra-high',
		}

		const result = v.safeParse(TaskSchema, rawTask)
		assert.equal(result.success, true)
		if (result.success) {
			assert.equal(result.output.priority, 'ultra-high')
		}
	})

	it('validates an entire Snapshot payload', () => {
		const rawSnapshot: SnapshotInput = {
			config: {
				project: {
					name: 'Jokateko',
					description: 'Markdown Kanban',
				},
				board: {
					columns: [
						{ id: 'backlog', name: 'Backlog', color: '#64748b' },
						{ id: 'ready', name: 'Ready', color: '#3b82f6' },
					],
				},
			},
			tasks: [
				{
					id: 'task-1',
					title: 'First',
					status: 'ready',
					priority: 'high',
					tags: ['core'],
					summary: 'Initial',
					dependencies: [],
				},
			],
			milestones: [
				{
					id: 'm1',
					title: 'Milestone 1',
					status: 'open',
					is_archived: false,
					tags: [],
					summary: 'Target 1',
					total_tasks: 1,
					completed_tasks: 0,
					progress_percentage: 0,
				},
			],
			strategies: [
				{
					id: 's1',
					title: 'Architecture',
					tier: 1,
					tags: [],
					summary: 'Core design',
				},
			],
			glossary: [
				{
					id: 'g1',
					title: 'Task',
					tags: [],
					summary: 'A unit of work',
				},
			],
		}

		const result = v.safeParse(SnapshotSchema, rawSnapshot)
		assert.equal(result.success, true)
		if (result.success) {
			assert.deepEqual(result.output.decisions, [])
		}
	})

	it('validates a Snapshot payload containing decisions with unavailable static media', () => {
		const rawSnapshot: SnapshotInput = {
			config: {
				project: { name: 'Static Export', description: '' },
				board: { columns: [{ id: 'backlog', name: 'Backlog', color: '#999' }] },
			},
			tasks: [],
			milestones: [],
			strategies: [],
			glossary: [],
			decisions: [
				{
					id: '261216-static-dec',
					title: 'Static Decision',
					status: 'pending',
					priority: 'high',
					summary: 'Exported offline decision',
					selection_mode: 'single',
					question_media: [
						{
							id: '261216-0123456789abcdef.webp',
							kind: 'image',
							mime: 'image/webp',
							filename: 'mockup.webp',
							size: 12000,
							sha256: '0123456789abcdef',
							alt: 'Mockup not bundled in static HTML',
							available: false,
						},
					],
					tags: ['ui'],
				},
			],
		}

		const result = v.safeParse(SnapshotSchema, rawSnapshot)
		assert.equal(result.success, true)
		if (result.success) {
			assert.equal(result.output.decisions.length, 1)
			assert.equal(result.output.decisions[0].id, '261216-static-dec')
			assert.equal(
				result.output.decisions[0].question_media?.[0].available,
				false,
			)
		}
	})

	it('validates live REST BoardState payload', () => {
		const rawBoard = {
			project_name: 'Jokateko Live',
			columns: [
				{
					id: 'ready',
					name: 'Ready',
					color: '#3b82f6',
					tasks: [
						{
							id: 'task-2',
							title: 'Second',
							status: 'ready',
							priority: 'low',
						},
					],
					count: 1,
				},
			],
		}

		const result = v.safeParse(BoardStateSchema, rawBoard)
		assert.equal(result.success, true)
		if (result.success) {
			assert.equal(result.output.columns[0].tasks[0].priority, 'low')
		}
	})

	it('validates custom strategy tiers in snapshot', () => {
		const snapshotWithTiers: SnapshotInput = {
			config: {
				project: { name: 'Tier Project', description: '' },
				board: { columns: [{ id: 'col1', name: 'Col 1', color: '#000' }] },
				tiers: [
					{
						id: '1',
						name: 'Tier 1',
						title: 'Core Invariants',
						summary: 'Zero CGO invariants',
						color: '#3b82f6',
					},
					{
						id: 'domain',
						name: 'Domain',
						title: 'Domain Patterns',
						summary: 'Architectural domain patterns',
						color: '#a855f7',
					},
				],
			},
			tasks: [],
			milestones: [],
			strategies: [
				{
					id: 'core-rule',
					title: 'Core Rule',
					tier: 'domain',
					summary: 'Rule summary',
				},
			],
			glossary: [],
		}

		const result = v.safeParse(SnapshotSchema, snapshotWithTiers)
		assert.equal(result.success, true)
		if (result.success) {
			assert.equal(result.output.config.tiers?.length, 2)
			assert.equal(result.output.strategies[0].tier, 'domain')
		}
	})

	it('validates DecisionSchema with options, badges, media, and cross-links', () => {
		const rawDecision = {
			id: '261216-choose-media-format',
			title: 'Choose default media format',
			status: 'pending',
			priority: 'high',
			summary: 'Select WebP vs PNG for screenshots',
			selection_mode: 'single',
			asked_by: 'agent:architect',
			options: [
				{
					id: 'webp',
					label: 'Use WebP',
					recommended: true,
					current: true,
					description: 'Smaller files with broad support',
					description_html: '<p>Smaller files with broad support</p>',
					media: [
						{
							id: '261216-0123456789abcdef.webp',
							kind: 'image',
							mime: 'image/webp',
							filename: 'sample.webp',
							size: 42100,
							sha256: '0123456789abcdef',
							alt: 'Side-by-side WebP comparison screenshot',
							available: true,
						},
					],
				},
				{
					id: 'mp4',
					label: 'Use MP4',
					media: [
						{
							id: '261216-fedcba9876543210.mp4',
							kind: 'video',
							mime: 'video/mp4',
							filename: 'demo.mp4',
							size: 512000,
							sha256: 'fedcba9876543210',
							alt: 'Looping UI transition clip',
							play_type: 'autoplay-loop',
							available: false,
						},
					],
				},
			],
			tasks: ['261216-task-1'],
			milestones: ['261216-decisions-pwa'],
			strategies: ['architecture'],
			glossary: ['decision'],
			decisions: ['261215-prior-choice'],
			linked_by_decisions: ['261217-follow-up'],
			tags: ['ui', 'frontend'],
			question: 'Which format should we prefer?',
			question_html: '<p>Which format should we prefer?</p>',
		}

		const result = v.safeParse(DecisionSchema, rawDecision)
		assert.equal(result.success, true)
		if (result.success) {
			assert.equal(result.output.options?.[0].recommended, true)
			assert.equal(result.output.options?.[0].current, true)
			assert.equal(
				result.output.options?.[1].media?.[0].play_type,
				'autoplay-loop',
			)
			assert.equal(result.output.options?.[1].media?.[0].available, false)
			assert.deepEqual(result.output.linked_by_decisions, ['261217-follow-up'])
		}
	})

	it('applies DecisionSchema defaults and rejects invalid status or media kind', () => {
		const minimal = v.safeParse(DecisionSchema, {
			id: '261216-min',
			title: 'Minimal decision',
		})
		assert.equal(minimal.success, true)
		if (minimal.success) {
			assert.equal(minimal.output.status, 'pending')
			assert.equal(minimal.output.priority, 'medium')
			assert.equal(minimal.output.selection_mode, 'none')
			assert.deepEqual(minimal.output.tags, [])
		}

		const badStatus = v.safeParse(DecisionSchema, {
			id: '261216-bad',
			title: 'Bad status',
			status: 'unknown_status',
		})
		assert.equal(badStatus.success, false)

		const badMedia = v.safeParse(MediaDescriptorSchema, {
			id: 'bad.wav',
			kind: 'audio',
			mime: 'audio/wav',
			filename: 'bad.wav',
			size: 100,
			sha256: 'abc',
			alt: 'Audio clip',
			available: true,
		})
		assert.equal(badMedia.success, false)
	})
})
