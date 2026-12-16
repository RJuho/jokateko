import { Contrast, Monitor, Moon, Sun } from '@lucide/solid'
import { createMemo, Match, Switch } from 'solid-js'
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
export function ThemeToggle(props: ThemeToggleProps) {
	const currentLabel = createMemo(() => {
		const pref = themePreference()
		if (pref === SYSTEM_THEME) return t('arial_theme_system_label')
		if (pref === LIGHT_THEME) return t('arial_theme_light_label')
		if (pref === OLED_THEME) return t('arial_theme_oled_label')
		return t('arial_theme_dark_label')
	})

	return (
		<button
			type='button'
			class='jk-btn jk-theme-btn jk-glass-cell'
			data-variant='cell'
			data-theme-state={themePreference()}
			data-testid={props.testId}
			onClick={() => cycleTheme()}
			aria-label={currentLabel()}
			title={currentLabel()}
		>
			<Switch fallback={<Moon class='jk-icon-md' aria-hidden='true' />}>
				<Match when={themePreference() === SYSTEM_THEME}>
					<Monitor class='jk-icon-md' aria-hidden='true' />
				</Match>
				<Match when={themePreference() === LIGHT_THEME}>
					<Sun class='jk-icon-md' aria-hidden='true' />
				</Match>
				<Match when={themePreference() === OLED_THEME}>
					<Contrast class='jk-icon-md' aria-hidden='true' />
				</Match>
			</Switch>
		</button>
	)
}
