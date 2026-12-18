/**
 * Dependency-free ISO/IEC 18004 QR Code encoder (Byte mode, ECC levels L and M,
 * Versions 1..15) for rendering local P2P pairing QR codes as crisp inline SVG.
 */

export type QrEccLevel = 'L' | 'M'

export interface QrMatrix {
	version: number
	size: number
	modules: boolean[][]
}

export interface QrSvgData {
	version: number
	size: number
	viewBox: string
	path: string
}

interface VersionSpec {
	ecPerBlock: number
	g1Blocks: number
	g1Data: number
	g2Blocks: number
	g2Data: number
}

// ISO/IEC 18004 Table 9 block specifications for Versions 1..15
const VERSION_SPECS: Record<QrEccLevel, readonly VersionSpec[]> = {
	L: [
		{ ecPerBlock: 7, g1Blocks: 1, g1Data: 19, g2Blocks: 0, g2Data: 0 }, // V1
		{ ecPerBlock: 10, g1Blocks: 1, g1Data: 34, g2Blocks: 0, g2Data: 0 }, // V2
		{ ecPerBlock: 15, g1Blocks: 1, g1Data: 55, g2Blocks: 0, g2Data: 0 }, // V3
		{ ecPerBlock: 20, g1Blocks: 1, g1Data: 80, g2Blocks: 0, g2Data: 0 }, // V4
		{ ecPerBlock: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0 }, // V5
		{ ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 0, g2Data: 0 }, // V6
		{ ecPerBlock: 20, g1Blocks: 2, g1Data: 78, g2Blocks: 0, g2Data: 0 }, // V7
		{ ecPerBlock: 24, g1Blocks: 2, g1Data: 97, g2Blocks: 0, g2Data: 0 }, // V8
		{ ecPerBlock: 30, g1Blocks: 2, g1Data: 116, g2Blocks: 0, g2Data: 0 }, // V9
		{ ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 2, g2Data: 69 }, // V10
		{ ecPerBlock: 20, g1Blocks: 4, g1Data: 81, g2Blocks: 0, g2Data: 0 }, // V11
		{ ecPerBlock: 24, g1Blocks: 2, g1Data: 92, g2Blocks: 2, g2Data: 93 }, // V12
		{ ecPerBlock: 26, g1Blocks: 4, g1Data: 107, g2Blocks: 0, g2Data: 0 }, // V13
		{ ecPerBlock: 30, g1Blocks: 3, g1Data: 115, g2Blocks: 1, g2Data: 116 }, // V14
		{ ecPerBlock: 22, g1Blocks: 5, g1Data: 87, g2Blocks: 1, g2Data: 88 }, // V15
	],
	M: [
		{ ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0 }, // V1
		{ ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0 }, // V2
		{ ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0 }, // V3
		{ ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0 }, // V4
		{ ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0 }, // V5
		{ ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0 }, // V6
		{ ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0 }, // V7
		{ ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39 }, // V8
		{ ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37 }, // V9
		{ ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44 }, // V10
		{ ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51 }, // V11
		{ ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37 }, // V12
		{ ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38 }, // V13
		{ ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41 }, // V14
		{ ecPerBlock: 24, g1Blocks: 5, g1Data: 41, g2Blocks: 5, g2Data: 42 }, // V15
	],
}

// ISO/IEC 18004 Table E.1 alignment pattern coordinates for Versions 1..15
const ALIGNMENT_COORDS: readonly (readonly number[])[] = [
	[], // V1
	[6, 18], // V2
	[6, 22], // V3
	[6, 26], // V4
	[6, 30], // V5
	[6, 34], // V6
	[6, 22, 38], // V7
	[6, 24, 42], // V8
	[6, 26, 46], // V9
	[6, 28, 50], // V10
	[6, 30, 54], // V11
	[6, 32, 58], // V12
	[6, 34, 62], // V13
	[6, 26, 46, 66], // V14
	[6, 26, 48, 70], // V15
]

const ECC_FORMAT_BITS: Record<QrEccLevel, number> = {
	L: 0b01,
	M: 0b00,
}

const PAD_BYTES = [0xec, 0x11] as const

// Precomputed GF(256) exp/log tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
	let x = 1
	for (let i = 0; i < 255; i++) {
		GF_EXP[i] = x
		GF_LOG[x] = i
		x <<= 1
		if (x & 0x100) {
			x ^= 0x11d
		}
	}
	for (let i = 255; i < 512; i++) {
		GF_EXP[i] = GF_EXP[i - 255]
	}
}

function gfMul(a: number, b: number): number {
	if (a === 0 || b === 0) return 0
	return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
	let poly = new Uint8Array([1])
	for (let i = 0; i < degree; i++) {
		const next = new Uint8Array(poly.length + 1)
		const factor = GF_EXP[i]
		for (let j = 0; j < poly.length; j++) {
			next[j] ^= poly[j]
			next[j + 1] ^= gfMul(poly[j], factor)
		}
		poly = next
	}
	return poly
}

function rsComputeEcc(data: Uint8Array, ecCount: number): Uint8Array {
	const gen = rsGeneratorPoly(ecCount)
	const rem = new Uint8Array(ecCount)
	for (let i = 0; i < data.length; i++) {
		const factor = data[i] ^ rem[0]
		rem.copyWithin(0, 1)
		rem[ecCount - 1] = 0
		if (factor !== 0) {
			for (let j = 0; j < ecCount; j++) {
				rem[j] ^= gfMul(gen[j + 1], factor)
			}
		}
	}
	return rem
}

function selectVersion(byteLength: number, ecc: QrEccLevel): number {
	const specs = VERSION_SPECS[ecc]
	for (let idx = 0; idx < specs.length; idx++) {
		const version = idx + 1
		const spec = specs[idx]
		const totalDataBytes =
			spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data
		const countBits = version <= 9 ? 8 : 16
		const requiredBits = 4 + countBits + byteLength * 8
		if (requiredBits <= totalDataBytes * 8) {
			return version
		}
	}
	throw new Error(
		`QR payload too large (${byteLength} bytes) for ECC level ${ecc} (versions 1..15)`,
	)
}

function buildDataCodewords(
	bytes: Uint8Array,
	version: number,
	totalDataBytes: number,
): Uint8Array {
	const bits: number[] = []
	const pushBits = (val: number, len: number) => {
		for (let i = len - 1; i >= 0; i--) {
			bits.push((val >>> i) & 1)
		}
	}

	// Byte mode indicator (0100)
	pushBits(0b0100, 4)
	// Character count indicator
	pushBits(bytes.length, version <= 9 ? 8 : 16)
	// Payload bytes
	for (let i = 0; i < bytes.length; i++) {
		pushBits(bytes[i], 8)
	}

	const capacityBits = totalDataBytes * 8
	// Terminator (up to 4 zero bits)
	const termLen = Math.min(4, capacityBits - bits.length)
	for (let i = 0; i < termLen; i++) bits.push(0)
	// Pad to byte boundary
	while (bits.length % 8 !== 0) bits.push(0)

	const out = new Uint8Array(totalDataBytes)
	const byteCount = bits.length / 8
	for (let i = 0; i < byteCount; i++) {
		let b = 0
		for (let bit = 0; bit < 8; bit++) {
			b = (b << 1) | bits[i * 8 + bit]
		}
		out[i] = b
	}

	let padIdx = 0
	for (let i = byteCount; i < totalDataBytes; i++) {
		out[i] = PAD_BYTES[padIdx % 2]
		padIdx++
	}
	return out
}

function interleaveCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
	const dataBlocks: Uint8Array[] = []
	const ecBlocks: Uint8Array[] = []
	let offset = 0

	for (let i = 0; i < spec.g1Blocks; i++) {
		const blk = data.slice(offset, offset + spec.g1Data)
		offset += spec.g1Data
		dataBlocks.push(blk)
		ecBlocks.push(rsComputeEcc(blk, spec.ecPerBlock))
	}
	for (let i = 0; i < spec.g2Blocks; i++) {
		const blk = data.slice(offset, offset + spec.g2Data)
		offset += spec.g2Data
		dataBlocks.push(blk)
		ecBlocks.push(rsComputeEcc(blk, spec.ecPerBlock))
	}

	const totalBlocks = spec.g1Blocks + spec.g2Blocks
	const totalBytes = data.length + totalBlocks * spec.ecPerBlock
	const result = new Uint8Array(totalBytes)
	let pos = 0

	const maxDataLen = Math.max(spec.g1Data, spec.g2Data)
	for (let i = 0; i < maxDataLen; i++) {
		for (const blk of dataBlocks) {
			if (i < blk.length) {
				result[pos++] = blk[i]
			}
		}
	}
	for (let i = 0; i < spec.ecPerBlock; i++) {
		for (const ec of ecBlocks) {
			result[pos++] = ec[i]
		}
	}
	return result
}

function drawFinderPattern(
	modules: boolean[][],
	isFunction: boolean[][],
	row: number,
	col: number,
	size: number,
): void {
	for (let dy = -1; dy <= 7; dy++) {
		const y = row + dy
		if (y < 0 || y >= size) continue
		for (let dx = -1; dx <= 7; dx++) {
			const x = col + dx
			if (x < 0 || x >= size) continue
			const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6
			const onBorder = dy === 0 || dy === 6 || dx === 0 || dx === 6
			const inCenter = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4
			modules[y][x] = inOuter && (onBorder || inCenter)
			isFunction[y][x] = true
		}
	}
}

function drawAlignmentPattern(
	modules: boolean[][],
	isFunction: boolean[][],
	centerRow: number,
	centerCol: number,
): void {
	for (let dy = -2; dy <= 2; dy++) {
		for (let dx = -2; dx <= 2; dx++) {
			const dist = Math.max(Math.abs(dy), Math.abs(dx))
			modules[centerRow + dy][centerCol + dx] = dist !== 1
			isFunction[centerRow + dy][centerCol + dx] = true
		}
	}
}

function computeFormatBits(ecc: QrEccLevel, mask: number): number {
	const data = (ECC_FORMAT_BITS[ecc] << 3) | mask
	let rem = data << 10
	for (let i = 14; i >= 10; i--) {
		if ((rem >>> i) & 1) {
			rem ^= 0x537 << (i - 10)
		}
	}
	return ((data << 10) | rem) ^ 0x5412
}

function drawFormatBits(
	modules: boolean[][],
	isFunction: boolean[][],
	ecc: QrEccLevel,
	mask: number,
	size: number,
): void {
	const bits = computeFormatBits(ecc, mask)
	const bitAt = (idx: number) => ((bits >>> idx) & 1) !== 0

	// Top-left horizontal (row 8, cols 0..5, 7, 8) -> bits 14..7
	const tlCols = [0, 1, 2, 3, 4, 5, 7, 8]
	for (let i = 0; i < tlCols.length; i++) {
		modules[8][tlCols[i]] = bitAt(14 - i)
		isFunction[8][tlCols[i]] = true
	}
	// Top-left vertical (col 8, rows 7, 5..0) -> bits 6..0
	const tlRows = [7, 5, 4, 3, 2, 1, 0]
	for (let i = 0; i < tlRows.length; i++) {
		modules[tlRows[i]][8] = bitAt(6 - i)
		isFunction[tlRows[i]][8] = true
	}

	// Bottom-left vertical (col 8, rows size-1..size-7) -> bits 14..8
	for (let i = 0; i < 7; i++) {
		modules[size - 1 - i][8] = bitAt(14 - i)
		isFunction[size - 1 - i][8] = true
	}
	// Dark module
	modules[size - 8][8] = true
	isFunction[size - 8][8] = true

	// Top-right horizontal (row 8, cols size-8..size-1) -> bits 7..0
	for (let i = 0; i < 8; i++) {
		modules[8][size - 8 + i] = bitAt(7 - i)
		isFunction[8][size - 8 + i] = true
	}
}

function drawVersionBits(
	modules: boolean[][],
	isFunction: boolean[][],
	version: number,
	size: number,
): void {
	if (version < 7) return
	let rem = version << 12
	for (let i = 17; i >= 12; i--) {
		if ((rem >>> i) & 1) {
			rem ^= 0x1f25 << (i - 12)
		}
	}
	const bits = (version << 12) | rem
	for (let i = 0; i < 18; i++) {
		const bit = ((bits >>> i) & 1) !== 0
		const a = Math.floor(i / 3)
		const b = size - 11 + (i % 3)
		modules[b][a] = bit
		isFunction[b][a] = true
		modules[a][b] = bit
		isFunction[a][b] = true
	}
}

function setupFunctionPatterns(
	version: number,
	ecc: QrEccLevel,
): { modules: boolean[][]; isFunction: boolean[][] } {
	const size = 17 + 4 * version
	const modules: boolean[][] = Array.from({ length: size }, () =>
		Array<boolean>(size).fill(false),
	)
	const isFunction: boolean[][] = Array.from({ length: size }, () =>
		Array<boolean>(size).fill(false),
	)

	// Timing patterns
	for (let i = 0; i < size; i++) {
		const dark = i % 2 === 0
		modules[6][i] = dark
		isFunction[6][i] = true
		modules[i][6] = dark
		isFunction[i][6] = true
	}

	// Finder patterns + separators
	drawFinderPattern(modules, isFunction, 0, 0, size)
	drawFinderPattern(modules, isFunction, 0, size - 7, size)
	drawFinderPattern(modules, isFunction, size - 7, 0, size)

	// Alignment patterns
	const coords = ALIGNMENT_COORDS[version - 1]
	for (const r of coords) {
		for (const c of coords) {
			// Skip the three finder corners
			if (
				(r === 6 && c === 6)
				|| (r === 6 && c === coords[coords.length - 1])
				|| (r === coords[coords.length - 1] && c === 6)
			) {
				continue
			}
			drawAlignmentPattern(modules, isFunction, r, c)
		}
	}

	// Reserve format info (placeholder mask 0) and version info
	drawFormatBits(modules, isFunction, ecc, 0, size)
	drawVersionBits(modules, isFunction, version, size)

	return { modules, isFunction }
}

function placeDataBits(
	modules: boolean[][],
	isFunction: boolean[][],
	codewords: Uint8Array,
): void {
	const size = modules.length
	let bitIdx = 0
	const totalBits = codewords.length * 8
	let upward = true

	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5 // Skip vertical timing column
		for (let vert = 0; vert < size; vert++) {
			const row = upward ? size - 1 - vert : vert
			for (let j = 0; j < 2; j++) {
				const col = right - j
				if (isFunction[row][col]) continue
				let bit = false
				if (bitIdx < totalBits) {
					bit = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0
					bitIdx++
				}
				modules[row][col] = bit
			}
		}
		upward = !upward
	}
}

function maskPredicate(mask: number, r: number, c: number): boolean {
	switch (mask) {
		case 0:
			return (r + c) % 2 === 0
		case 1:
			return r % 2 === 0
		case 2:
			return c % 3 === 0
		case 3:
			return (r + c) % 3 === 0
		case 4:
			return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
		case 5:
			return ((r * c) % 2) + ((r * c) % 3) === 0
		case 6:
			return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
		case 7:
			return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
		default:
			return false
	}
}

function applyMask(
	base: boolean[][],
	isFunction: boolean[][],
	mask: number,
	ecc: QrEccLevel,
): boolean[][] {
	const size = base.length
	const out = base.map((row, r) =>
		row.map((cell, c) =>
			isFunction[r][c] ? cell : maskPredicate(mask, r, c) ? !cell : cell,
		),
	)
	drawFormatBits(out, isFunction, ecc, mask, size)
	return out
}

function computePenaltyScore(modules: boolean[][]): number {
	const size = modules.length
	let score = 0

	// Rule 1: 5+ consecutive same-color modules in rows and columns
	for (let r = 0; r < size; r++) {
		let runColor = modules[r][0]
		let runLen = 1
		for (let c = 1; c < size; c++) {
			if (modules[r][c] === runColor) {
				runLen++
			} else {
				if (runLen >= 5) score += 3 + (runLen - 5)
				runColor = modules[r][c]
				runLen = 1
			}
		}
		if (runLen >= 5) score += 3 + (runLen - 5)
	}
	for (let c = 0; c < size; c++) {
		let runColor = modules[0][c]
		let runLen = 1
		for (let r = 1; r < size; r++) {
			if (modules[r][c] === runColor) {
				runLen++
			} else {
				if (runLen >= 5) score += 3 + (runLen - 5)
				runColor = modules[r][c]
				runLen = 1
			}
		}
		if (runLen >= 5) score += 3 + (runLen - 5)
	}

	// Rule 2: 2x2 blocks of same color
	for (let r = 0; r < size - 1; r++) {
		for (let c = 0; c < size - 1; c++) {
			const v = modules[r][c]
			if (
				v === modules[r][c + 1]
				&& v === modules[r + 1][c]
				&& v === modules[r + 1][c + 1]
			) {
				score += 3
			}
		}
	}

	// Rule 3: Finder-like pattern (1:1:3:1:1 with 4 light modules on either side)
	const matchesFinderPattern = (get: (i: number) => boolean, start: number) => {
		const p1 = [
			true,
			false,
			true,
			true,
			true,
			false,
			true,
			false,
			false,
			false,
			false,
		]
		const p2 = [
			false,
			false,
			false,
			false,
			true,
			false,
			true,
			true,
			true,
			false,
			true,
		]
		let m1 = true
		let m2 = true
		for (let k = 0; k < 11; k++) {
			const v = get(start + k)
			if (v !== p1[k]) m1 = false
			if (v !== p2[k]) m2 = false
			if (!m1 && !m2) return false
		}
		return true
	}
	for (let r = 0; r < size; r++) {
		for (let c = 0; c <= size - 11; c++) {
			if (matchesFinderPattern((i) => modules[r][i], c)) score += 40
		}
	}
	for (let c = 0; c < size; c++) {
		for (let r = 0; r <= size - 11; r++) {
			if (matchesFinderPattern((i) => modules[i][c], r)) score += 40
		}
	}

	// Rule 4: Balance of dark modules
	let darkCount = 0
	for (let r = 0; r < size; r++) {
		for (let c = 0; c < size; c++) {
			if (modules[r][c]) darkCount++
		}
	}
	const total = size * size
	const percent = (darkCount * 100) / total
	const k = Math.floor(Math.abs(percent - 50) / 5)
	score += k * 10

	return score
}

/**
 * Encodes UTF-8 text into a standard QR Code boolean matrix (Versions 1..15).
 */
export function encodeQr(text: string, ecc: QrEccLevel = 'M'): QrMatrix {
	if (!text) {
		throw new Error('QR payload cannot be empty')
	}
	const bytes = new TextEncoder().encode(text)
	const version = selectVersion(bytes.length, ecc)
	const spec = VERSION_SPECS[ecc][version - 1]
	const totalDataBytes =
		spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data

	const dataCodewords = buildDataCodewords(bytes, version, totalDataBytes)
	const finalCodewords = interleaveCodewords(dataCodewords, spec)
	const { modules: base, isFunction } = setupFunctionPatterns(version, ecc)
	placeDataBits(base, isFunction, finalCodewords)

	let bestModules = applyMask(base, isFunction, 0, ecc)
	let bestPenalty = computePenaltyScore(bestModules)
	for (let mask = 1; mask < 8; mask++) {
		const candidate = applyMask(base, isFunction, mask, ecc)
		const penalty = computePenaltyScore(candidate)
		if (penalty < bestPenalty) {
			bestPenalty = penalty
			bestModules = candidate
		}
	}

	return {
		version,
		size: bestModules.length,
		modules: bestModules,
	}
}

/**
 * Converts a QR matrix into a single compact SVG `<path d="...">` string,
 * merging horizontal dark runs so there are zero anti-aliasing seams.
 */
export function qrToSvgPath(matrix: QrMatrix, quietZone = 4): string {
	const parts: string[] = []
	const { size, modules } = matrix
	for (let r = 0; r < size; r++) {
		let c = 0
		while (c < size) {
			if (!modules[r][c]) {
				c++
				continue
			}
			const start = c
			while (c < size && modules[r][c]) {
				c++
			}
			const runLen = c - start
			parts.push(
				`M${start + quietZone},${r + quietZone}h${runLen}v1h-${runLen}z`,
			)
		}
	}
	return parts.join('')
}

/**
 * Convenience helper returning SVG `viewBox` and merged dark-module `path`.
 */
export function encodeQrSvg(
	text: string,
	options: { ecc?: QrEccLevel; quietZone?: number } = {},
): QrSvgData {
	const ecc = options.ecc ?? 'M'
	const quietZone = options.quietZone ?? 4
	const matrix = encodeQr(text, ecc)
	const totalSize = matrix.size + quietZone * 2
	return {
		version: matrix.version,
		size: totalSize,
		viewBox: `0 0 ${totalSize} ${totalSize}`,
		path: qrToSvgPath(matrix, quietZone),
	}
}
