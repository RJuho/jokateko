import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getContrastTextColor } from './colors'

describe('getContrastTextColor', () => {
	it('returns white text for dark or vibrant priority colors', () => {
		assert.equal(getContrastTextColor('#ef4444'), '#ffffff') // Red
		assert.equal(getContrastTextColor('#f97316'), '#ffffff') // Orange
		assert.equal(getContrastTextColor('#3b82f6'), '#ffffff') // Blue
		assert.equal(getContrastTextColor('#000000'), '#ffffff') // Black
	})

	it('returns dark text for light or pastel priority colors', () => {
		assert.equal(getContrastTextColor('#eab308'), '#0f172a') // Yellow
		assert.equal(getContrastTextColor('#ffffff'), '#0f172a') // White
		assert.equal(getContrastTextColor('#fef08a'), '#0f172a') // Light yellow
	})

	it('handles shorthand 3-digit hex colors', () => {
		assert.equal(getContrastTextColor('#fff'), '#0f172a')
		assert.equal(getContrastTextColor('#000'), '#ffffff')
	})

	it('falls back to white for undefined or invalid hex input', () => {
		assert.equal(getContrastTextColor(undefined), '#ffffff')
		assert.equal(getContrastTextColor(''), '#ffffff')
		assert.equal(getContrastTextColor('red'), '#ffffff')
	})
})
