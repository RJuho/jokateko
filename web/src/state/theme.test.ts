import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { flush } from 'solid-js'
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
		assert.equal(themePreference(), SYSTEM_THEME)
		// Without window.matchMedia (Node), system resolves to dark ('sunset')
		assert.equal(theme(), DARK_THEME)
		assert.equal(isDarkTheme(), true)
	})

	it('reports isDarkTheme accurately across all 4 states', () => {
		setTheme(LIGHT_THEME)
		flush()
		assert.equal(themePreference(), LIGHT_THEME)
		assert.equal(theme(), LIGHT_THEME)
		assert.equal(isDarkTheme(), false)

		setTheme(DARK_THEME)
		flush()
		assert.equal(themePreference(), DARK_THEME)
		assert.equal(theme(), DARK_THEME)
		assert.equal(isDarkTheme(), true)

		setTheme(OLED_THEME)
		flush()
		assert.equal(themePreference(), OLED_THEME)
		assert.equal(theme(), OLED_THEME)
		assert.equal(isDarkTheme(), true)

		setTheme(SYSTEM_THEME)
		flush()
		assert.equal(themePreference(), SYSTEM_THEME)
		assert.equal(theme(), DARK_THEME)
		assert.equal(isDarkTheme(), true)
	})

	it('cycles system -> winter -> sunset -> black -> system', () => {
		setTheme(SYSTEM_THEME)
		flush()

		assert.equal(cycleTheme(), LIGHT_THEME)
		flush()
		assert.equal(themePreference(), LIGHT_THEME)
		assert.equal(theme(), LIGHT_THEME)
		assert.equal(isDarkTheme(), false)

		assert.equal(cycleTheme(), DARK_THEME)
		flush()
		assert.equal(themePreference(), DARK_THEME)
		assert.equal(theme(), DARK_THEME)
		assert.equal(isDarkTheme(), true)

		assert.equal(cycleTheme(), OLED_THEME)
		flush()
		assert.equal(themePreference(), OLED_THEME)
		assert.equal(theme(), OLED_THEME)
		assert.equal(isDarkTheme(), true)

		assert.equal(cycleTheme(), SYSTEM_THEME)
		flush()
		assert.equal(themePreference(), SYSTEM_THEME)
		assert.equal(theme(), DARK_THEME)
		assert.equal(isDarkTheme(), true)
	})

	it('falls back to system theme when cycling from an unknown preference', () => {
		setTheme('custom-unknown-theme')
		flush()
		assert.equal(cycleTheme(), SYSTEM_THEME)
		flush()
		assert.equal(themePreference(), SYSTEM_THEME)
	})
})
