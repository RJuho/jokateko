import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	parseByteRange,
	parseMediaProxyPath,
	sanitizeMediaMime,
	sanitizeNotificationUrl,
	shouldBypassServiceWorker,
} from './swRoutes'

describe('Service Worker route guards and media range parsing', () => {
	it('bypasses /install.sh and /jokateko/* strictly', () => {
		assert.equal(shouldBypassServiceWorker('/install.sh'), true)
		assert.equal(shouldBypassServiceWorker('/jokateko'), true)
		assert.equal(shouldBypassServiceWorker('/jokateko/'), true)
		assert.equal(shouldBypassServiceWorker('/jokateko/index.html'), true)
		assert.equal(shouldBypassServiceWorker('/jokateko/assets/app.js'), true)

		// PWA shell paths remain controlled
		assert.equal(shouldBypassServiceWorker('/'), false)
		assert.equal(shouldBypassServiceWorker('/index.html'), false)
		assert.equal(shouldBypassServiceWorker('/manifest.webmanifest'), false)
		assert.equal(shouldBypassServiceWorker('/__p2p/media/clip-1.mp4'), false)
		assert.equal(shouldBypassServiceWorker('/install.sh.bak'), false)
		assert.equal(shouldBypassServiceWorker('/jokateko-other'), false)
	})

	it('parses and validates /__p2p/media/<id> paths safely', () => {
		assert.equal(parseMediaProxyPath('/__p2p/media/shot-1.png'), 'shot-1.png')
		assert.equal(
			parseMediaProxyPath('/__p2p/media/demo-video-01.mp4'),
			'demo-video-01.mp4',
		)
		assert.equal(parseMediaProxyPath('/api/media/shot-1.png'), null)
		assert.equal(parseMediaProxyPath('/__p2p/media/'), null)
		assert.equal(parseMediaProxyPath('/__p2p/media/../secret.txt'), null)
		assert.equal(parseMediaProxyPath('/__p2p/media/UPPER.PNG'), null)
		assert.equal(parseMediaProxyPath('/__p2p/media/a/b.png'), null)
		assert.equal(parseMediaProxyPath('/__p2p/media/%E0%A4%A'), null)
	})

	it('parses single byte ranges and rejects invalid or multi-range headers', () => {
		assert.deepEqual(parseByteRange(null), {
			hasRange: false,
			start: 0,
			end: -1,
			valid: true,
		})
		assert.deepEqual(parseByteRange('bytes=0-'), {
			hasRange: true,
			start: 0,
			end: -1,
			valid: true,
		})
		assert.deepEqual(parseByteRange('bytes=1024-4095'), {
			hasRange: true,
			start: 1024,
			end: 4095,
			valid: true,
		})
		assert.deepEqual(parseByteRange('bytes=500-100'), {
			hasRange: true,
			start: 0,
			end: -1,
			valid: false,
		})
		assert.deepEqual(parseByteRange('bytes=0-10, 20-30'), {
			hasRange: true,
			start: 0,
			end: -1,
			valid: false,
		})
		assert.deepEqual(parseByteRange('items=0-10'), {
			hasRange: true,
			start: 0,
			end: -1,
			valid: false,
		})
	})

	it('enforces a strict allowlist of safe media MIME types', () => {
		assert.equal(sanitizeMediaMime('image/png'), 'image/png')
		assert.equal(sanitizeMediaMime('IMAGE/JPEG'), 'image/jpeg')
		assert.equal(sanitizeMediaMime('  image/webp  '), 'image/webp')
		assert.equal(sanitizeMediaMime('image/gif'), 'image/gif')
		assert.equal(sanitizeMediaMime('video/mp4'), 'video/mp4')
		assert.equal(sanitizeMediaMime('Video/WebM'), 'video/webm')

		// Active/HTML/SVG/unknown/parameterized MIME types must fall back safely
		assert.equal(sanitizeMediaMime('text/html'), 'application/octet-stream')
		assert.equal(
			sanitizeMediaMime('text/html; charset=utf-8'),
			'application/octet-stream',
		)
		assert.equal(sanitizeMediaMime('image/svg+xml'), 'application/octet-stream')
		assert.equal(
			sanitizeMediaMime('application/javascript'),
			'application/octet-stream',
		)
		assert.equal(
			sanitizeMediaMime('image/png; charset=utf-8'),
			'application/octet-stream',
		)
		assert.equal(sanitizeMediaMime(''), 'application/octet-stream')
		assert.equal(sanitizeMediaMime(undefined), 'application/octet-stream')
		assert.equal(sanitizeMediaMime(null), 'application/octet-stream')
	})

	it('validates notificationclick target URLs strictly', () => {
		assert.equal(sanitizeNotificationUrl('/#decisions'), '/#decisions')
		assert.equal(
			sanitizeNotificationUrl('/#decision/261216-abc-123'),
			'/#decision/261216-abc-123',
		)
		assert.equal(
			sanitizeNotificationUrl('/#decision/DEC-42'),
			'/#decision/DEC-42',
		)

		// Reject protocol-relative, cross-origin, traversal, and non-matching URLs
		assert.equal(sanitizeNotificationUrl('//evil.com'), '/#decisions')
		assert.equal(
			sanitizeNotificationUrl('//evil.com/#decisions'),
			'/#decisions',
		)
		assert.equal(
			sanitizeNotificationUrl('https://evil.com/#decisions'),
			'/#decisions',
		)
		assert.equal(sanitizeNotificationUrl('/#decision/foo/bar'), '/#decisions')
		assert.equal(sanitizeNotificationUrl('/#decision/../secret'), '/#decisions')
		assert.equal(sanitizeNotificationUrl('/#decision/'), '/#decisions')
		assert.equal(sanitizeNotificationUrl('/other'), '/#decisions')
		assert.equal(sanitizeNotificationUrl('javascript:alert(1)'), '/#decisions')
		assert.equal(sanitizeNotificationUrl(undefined), '/#decisions')
		assert.equal(sanitizeNotificationUrl(null), '/#decisions')
		assert.equal(sanitizeNotificationUrl(123), '/#decisions')
	})
})
