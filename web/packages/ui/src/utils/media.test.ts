import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { createHttpTransport, resetTransport, setTransport } from '../transport'
import {
	extractMermaidBlocks,
	formatBytes,
	prefersReducedMotion,
	resolveSafeMediaUrl,
} from './media'

afterEach(() => {
	resetTransport()
})

describe('media utilities', () => {
	it('formats byte sizes into human-readable units', () => {
		assert.equal(formatBytes(0), '0 B')
		assert.equal(formatBytes(-5), '0 B')
		assert.equal(formatBytes(512), '512 B')
		assert.equal(formatBytes(1024), '1.0 KB')
		assert.equal(formatBytes(1536), '1.5 KB')
		assert.equal(formatBytes(42_100), '41 KB')
		assert.equal(formatBytes(2_621_440), '2.5 MB')
		assert.equal(formatBytes(1_073_741_824), '1.0 GB')
	})

	it('resolves URLs only for available media with valid IDs', () => {
		setTransport(createHttpTransport())

		assert.equal(
			resolveSafeMediaUrl({
				id: '261216-0123456789abcdef.webp',
				available: true,
			}),
			'/api/media/261216-0123456789abcdef.webp',
		)
		assert.equal(
			resolveSafeMediaUrl({
				id: '261216-0123456789abcdef.webp',
				available: false,
			}),
			null,
		)
		assert.equal(
			resolveSafeMediaUrl({
				id: '../escape.png',
				available: true,
			}),
			null,
		)
	})

	it('extracts fenced mermaid blocks safely from markdown', () => {
		const md = [
			'Some intro text',
			'```mermaid',
			'flowchart TD',
			'  A --> B',
			'```',
			'Middle note with <script>alert(1)</script>',
			'```MERMAID',
			'sequenceDiagram',
			'  Alice->>Bob: Hi',
			'```',
			'```ts',
			'const x = 1',
			'```',
		].join('\n')

		assert.deepEqual(extractMermaidBlocks(md), [
			'flowchart TD\n  A --> B',
			'sequenceDiagram\n  Alice->>Bob: Hi',
		])
		assert.deepEqual(extractMermaidBlocks('Plain text without diagrams'), [])
	})

	it('returns false for prefersReducedMotion in headless Node without window.matchMedia', () => {
		assert.equal(prefersReducedMotion(), false)
	})
})
