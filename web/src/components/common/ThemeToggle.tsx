import { Contrast, Monitor, Moon, Sun } from 'lucide-preact'
import {
	cycleTheme,
	LIGHT_THEME,
	OLED_THEME,
	SYSTEM_THEME,
	themePreference,
} from '../../state/theme'
import { t } from '../../utils/i18n'

interface ThemeToggleProps {
	testId?: string
}

/** Cycles System -> Light (winter) -> Dark Grey (sunset) -> Black / OLED (black). */
export function ThemeToggle({ testId }: ThemeToggleProps) {
	const pref = themePreference.value
	const currentLabel =
		pref === SYSTEM_THEME
			? t('arial_theme_system_label')
			: pref === LIGHT_THEME
				? t('arial_theme_light_label')
				: pref === OLED_THEME
					? t('arial_theme_oled_label')
					: t('arial_theme_dark_label')

	return (
		<button
			type='button'
			class='jk-btn jk-theme-btn jk-glass-cell'
			data-variant='cell'
			data-theme-state={pref}
			data-testid={testId}
			onClick={cycleTheme}
			aria-label={currentLabel}
			title={currentLabel}
		>
			{pref === SYSTEM_THEME ? (
				<Monitor class='jk-icon-md' aria-hidden='true' />
			) : pref === LIGHT_THEME ? (
				<Sun class='jk-icon-md' aria-hidden='true' />
			) : pref === OLED_THEME ? (
				<Contrast class='jk-icon-md' aria-hidden='true' />
			) : (
				<Moon class='jk-icon-md' aria-hidden='true' />
			)}
		</button>
	)
}
