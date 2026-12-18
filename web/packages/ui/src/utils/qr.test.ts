import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { encodeQr, encodeQrSvg, type QrMatrix, qrToSvgPath } from './qr'

function assertFinderPattern(
	matrix: QrMatrix,
	topRow: number,
	leftCol: number,
): void {
	for (let r = 0; r < 7; r++) {
		for (let c = 0; c < 7; c++) {
			const expected =
				r === 0
				|| r === 6
				|| c === 0
				|| c === 6
				|| (r >= 2 && r <= 4 && c >= 2 && c <= 4)
			assert.equal(
				matrix.modules[topRow + r][leftCol + c],
				expected,
				`finder mismatch at (${topRow + r}, ${leftCol + c})`,
			)
		}
	}
}

describe('QR Code encoder', () => {
	it('encodes short text as Version 1 (21x21) with valid finder and timing patterns', () => {
		const qr = encodeQr('HELLO', 'M')
		assert.equal(qr.version, 1)
		assert.equal(qr.size, 21)
		assert.equal(qr.modules.length, 21)

		// Three 7x7 finder patterns
		assertFinderPattern(qr, 0, 0)
		assertFinderPattern(qr, 0, qr.size - 7)
		assertFinderPattern(qr, qr.size - 7, 0)

		// White separators around top-left finder
		for (let i = 0; i < 8; i++) {
			assert.equal(qr.modules[7][i], false)
			assert.equal(qr.modules[i][7], false)
		}

		// Timing patterns on row 6 and column 6
		for (let i = 8; i < qr.size - 8; i++) {
			assert.equal(qr.modules[6][i], i % 2 === 0)
			assert.equal(qr.modules[i][6], i % 2 === 0)
		}

		// Fixed dark module at (size - 8, 8)
		assert.equal(qr.modules[qr.size - 8][8], true)
	})

	it('auto-selects appropriate versions for 43-char auth codes and 180+ char pairing URLs', () => {
		const authCode = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE'
		assert.equal(authCode.length, 43)

		const qrCode = encodeQr(authCode, 'M')
		assert.equal(qrCode.version, 4) // V3 M holds 42 byte chars, V4 M holds 62
		assert.equal(qrCode.size, 17 + 4 * qrCode.version)
		assertFinderPattern(qrCode, 0, 0)
		assertFinderPattern(qrCode, 0, qrCode.size - 7)
		assertFinderPattern(qrCode, qrCode.size - 7, 0)

		// ~180-char pairing URL with signaling URL and project name
		const pairPayload = Buffer.from(
			JSON.stringify({
				v: 1,
				code: authCode,
				signal: 'https://signal.jokateko.dev',
				name: 'Jokateko Workspace',
			}),
		).toString('base64url')
		const pairUrl = `https://jokateko.dev/#pair=${pairPayload}`
		assert.ok(pairUrl.length >= 160 && pairUrl.length <= 240)

		const qrUrlM = encodeQr(pairUrl, 'M')
		assert.ok(qrUrlM.version >= 8 && qrUrlM.version <= 12)
		assert.equal(qrUrlM.size, 17 + 4 * qrUrlM.version)
		assertFinderPattern(qrUrlM, 0, 0)
		assertFinderPattern(qrUrlM, 0, qrUrlM.size - 7)
		assertFinderPattern(qrUrlM, qrUrlM.size - 7, 0)
		assert.equal(qrUrlM.modules[qrUrlM.size - 8][8], true)

		// Long ~320-char pairing URL at ECC L (versions 10..15 with 16-bit char count)
		const longUrl = `${pairUrl}&extra=${'x'.repeat(140)}`
		const qrLongL = encodeQr(longUrl, 'L')
		assert.ok(qrLongL.version >= 11 && qrLongL.version <= 15)
		assert.equal(qrLongL.size, 17 + 4 * qrLongL.version)
		assertFinderPattern(qrLongL, 0, 0)
	})

	it('generates compact merged SVG path with quiet zone', () => {
		const svg = encodeQrSvg('https://jokateko.dev', { ecc: 'L', quietZone: 4 })
		const expectedTotal = 17 + 4 * svg.version + 8
		assert.equal(svg.size, expectedTotal)
		assert.equal(svg.viewBox, `0 0 ${expectedTotal} ${expectedTotal}`)
		assert.ok(svg.path.startsWith('M4,4h7v1h-7z'))

		// Raw path helper matches
		const matrix = encodeQr('https://jokateko.dev', 'L')
		assert.equal(qrToSvgPath(matrix, 4), svg.path)
	})

	it('rejects empty and oversized payloads', () => {
		assert.throws(() => encodeQr(''), /cannot be empty/)
		assert.throws(() => encodeQr('a'.repeat(600), 'L'), /too large/)
	})
})
