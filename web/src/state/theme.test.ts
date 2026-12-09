import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	cycleTheme,
	DARK_THEME,
	isDarkTheme,
	LIGHT_THEME,
	OLED_THEME,
	SYSTEM_THEME,
	setTheme,
	THEME_ORDER,
	theme,
	themePreference,
} from './theme'

describe('Theme State & 4-State Cycling', () => {
	it('exports expected theme constants, order, and system default', () => {
		assert.equal(SYSTEM_THEME, 'system')
		assert.equal(LIGHT_THEME, 'winter')
		assert.equal(DARK_THEME, 'sunset')
		assert.equal(OLED_THEME, 'black')
		assert.deepEqual(THEME_ORDER, ['system', 'winter', 'sunset', 'black'])
		assert.equal(themePreference.value, SYSTEM_THEME)
		// Without window.matchMedia (Node), system resolves to dark ('sunset')
		assert.equal(theme.value, DARK_THEME)
		assert.equal(isDarkTheme.value, true)
	})

	it('reports isDarkTheme accurately across all 4 states', () => {
		setTheme(LIGHT_THEME)
		assert.equal(themePreference.value, LIGHT_THEME)
		assert.equal(theme.value, LIGHT_THEME)
		assert.equal(isDarkTheme.value, false)

		setTheme(DARK_THEME)
		assert.equal(themePreference.value, DARK_THEME)
		assert.equal(theme.value, DARK_THEME)
		assert.equal(isDarkTheme.value, true)

		setTheme(OLED_THEME)
		assert.equal(themePreference.value, OLED_THEME)
		assert.equal(theme.value, OLED_THEME)
		assert.equal(isDarkTheme.value, true)

		setTheme(SYSTEM_THEME)
		assert.equal(themePreference.value, SYSTEM_THEME)
		assert.equal(theme.value, DARK_THEME)
		assert.equal(isDarkTheme.value, true)
	})

	it('cycles system -> winter -> sunset -> black -> system', () => {
		setTheme(SYSTEM_THEME)

		assert.equal(cycleTheme(), LIGHT_THEME)
		assert.equal(themePreference.value, LIGHT_THEME)
		assert.equal(theme.value, LIGHT_THEME)
		assert.equal(isDarkTheme.value, false)

		assert.equal(cycleTheme(), DARK_THEME)
		assert.equal(themePreference.value, DARK_THEME)
		assert.equal(theme.value, DARK_THEME)
		assert.equal(isDarkTheme.value, true)

		assert.equal(cycleTheme(), OLED_THEME)
		assert.equal(themePreference.value, OLED_THEME)
		assert.equal(theme.value, OLED_THEME)
		assert.equal(isDarkTheme.value, true)

		assert.equal(cycleTheme(), SYSTEM_THEME)
		assert.equal(themePreference.value, SYSTEM_THEME)
		assert.equal(theme.value, DARK_THEME)
		assert.equal(isDarkTheme.value, true)
	})

	it('falls back to system theme when cycling from an unknown preference', () => {
		setTheme('custom-unknown-theme')
		assert.equal(cycleTheme(), SYSTEM_THEME)
		assert.equal(themePreference.value, SYSTEM_THEME)
	})
})
