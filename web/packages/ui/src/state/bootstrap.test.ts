import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	bootstrap,
	PAYLOAD_PLACEHOLDER,
	parseSnapshotContent,
	SCRIPT_DATA_ID,
} from './bootstrap'

function createMockDocument(scriptContent: string | null): Document {
	const elements = new Map<string, { textContent: string | null }>()
	if (scriptContent !== null) {
		elements.set(SCRIPT_DATA_ID, { textContent: scriptContent })
	}

	return {
		getElementById(id: string) {
			const el = elements.get(id)
			return el ? (el as unknown as HTMLElement) : null
		},
	} as unknown as Document
}

describe('Bootstrap Loader & Error Boundary', () => {
	it('boots into Client mode by default when script tag does not exist', () => {
		const doc = createMockDocument(null)
		const result = bootstrap(doc, { checkStorage: false })
		assert.equal(result.mode, 'client')
		assert.equal(result.snapshot, null)
		assert.deepEqual(result.warnings, [])
	})

	it('boots into Client mode when script tag contains placeholder comment', () => {
		const doc = createMockDocument(`\n  ${PAYLOAD_PLACEHOLDER}\n  `)
		const result = bootstrap(doc, { checkStorage: false })
		assert.equal(result.mode, 'client')
		assert.equal(result.snapshot, null)
		assert.deepEqual(result.warnings, [])
	})

	it('boots into Client mode when script tag is empty', () => {
		const doc = createMockDocument('   ')
		const result = bootstrap(doc, { checkStorage: false })
		assert.equal(result.mode, 'client')
		assert.equal(result.snapshot, null)
	})

	it('boots into Static mode when script tag contains valid snapshot', () => {
		const validSnapshot = {
			config: {
				project: { name: 'Test Project', description: 'Desc' },
				board: {
					columns: [{ id: 'c1', name: 'Col 1', color: '#123456' }],
				},
			},
			tasks: [
				{
					id: 't1',
					title: 'Task 1',
					status: 'c1',
					summary: 'Summary 1',
				},
			],
			milestones: [],
			strategies: [],
			glossary: [],
		}

		const doc = createMockDocument(JSON.stringify(validSnapshot))
		const result = bootstrap(doc)
		assert.equal(result.mode, 'static')
		assert.deepEqual(result.warnings, [])
		assert.notEqual(result.snapshot, null)
		assert.equal(result.snapshot?.config.project.name, 'Test Project')
		assert.equal(result.snapshot?.tasks[0].priority, 'medium') // default value applied
		assert.deepEqual(result.snapshot?.decisions, []) // defaults to [] when omitted
	})

	it('boots into Static mode and preserves exported decisions without embedded media', () => {
		const staticSnapshot = {
			config: {
				project: { name: 'Offline Export', description: '' },
				board: {
					columns: [{ id: 'c1', name: 'Col 1', color: '#123456' }],
				},
			},
			tasks: [],
			milestones: [],
			strategies: [],
			glossary: [],
			decisions: [
				{
					id: '261216-exported-choice',
					title: 'Choose layout',
					status: 'answered',
					priority: 'high',
					summary: 'Static decision summary',
					selection_mode: 'single',
					selected_options: ['opt-a'],
					options: [
						{
							id: 'opt-a',
							label: 'Swiss Grid',
							recommended: true,
						},
					],
					question_media: [
						{
							id: '261216-0123456789abcdef.webp',
							kind: 'image',
							mime: 'image/webp',
							filename: 'grid.webp',
							size: 8192,
							sha256: '0123456789abcdef',
							alt: 'Grid layout wireframe',
							available: false,
						},
					],
					answer: 'Use Swiss Grid.',
					answer_html: '<p>Use Swiss Grid.</p>',
					tags: ['ui'],
				},
			],
		}

		const doc = createMockDocument(JSON.stringify(staticSnapshot))
		const result = bootstrap(doc, { checkStorage: false })
		assert.equal(result.mode, 'static')
		assert.deepEqual(result.warnings, [])
		assert.equal(result.snapshot?.decisions.length, 1)
		assert.equal(result.snapshot?.decisions[0].id, '261216-exported-choice')
		assert.equal(
			result.snapshot?.decisions[0].question_media?.[0].available,
			false,
		)
	})

	it('boots into Static mode when snapshot text mentions the placeholder token', () => {
		const snapshot = {
			config: {
				project: { name: 'Test Project', description: 'Desc' },
				board: {
					columns: [{ id: 'c1', name: 'Col 1', color: '#123456' }],
				},
			},
			tasks: [],
			milestones: [],
			strategies: [],
			glossary: [
				{
					id: 'g1',
					term: 'Snapshot injection',
					definition: `Replaces ${PAYLOAD_PLACEHOLDER} with JSON`,
				},
			],
		}

		const doc = createMockDocument(JSON.stringify(snapshot))
		const result = bootstrap(doc, { checkStorage: false })
		assert.equal(result.mode, 'static')
		assert.equal(result.snapshot?.config.project.name, 'Test Project')
	})

	it('handles malformed JSON syntax gracefully with diagnostic error', () => {
		const doc = createMockDocument('{ invalid json')
		const result = bootstrap(doc)
		assert.equal(result.mode, 'static')
		assert.equal(result.snapshot, null)
		assert.ok(result.warnings.length > 0)
		assert.ok(
			result.warnings[0].includes('Failed to parse embedded JSON payload'),
		)
	})

	it('handles schema validation issues and produces detailed diagnostic warnings', () => {
		const invalidSnapshot = {
			config: {
				project: { name: 123 }, // invalid type: should be string
				board: { columns: [] },
			},
			tasks: [
				{
					id: 't1',
					title: 'Task 1',
					status: 'c1',
					priority: 99999, // invalid type: should be string
				},
			],
			milestones: [],
			strategies: [],
			glossary: [],
		}

		const doc = createMockDocument(JSON.stringify(invalidSnapshot))
		const result = bootstrap(doc)
		assert.equal(result.mode, 'static')
		assert.ok(result.warnings.length >= 2)
		assert.equal(
			result.warnings.some((w) => w.includes('config.project.name')),
			true,
		)
		assert.equal(
			result.warnings.some((w) => w.includes('tasks.0.priority')),
			true,
		)
	})

	it('parseSnapshotContent directly returns null on empty or placeholder', () => {
		assert.equal(parseSnapshotContent(undefined), null)
		assert.equal(parseSnapshotContent(''), null)
		assert.equal(
			parseSnapshotContent('/* JOKATEKO_PAYLOAD_PLACEHOLDER */'),
			null,
		)
	})
})
