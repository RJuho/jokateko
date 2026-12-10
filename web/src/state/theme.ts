import {
	createEffect,
	createMemo,
	createRoot,
	createSignal,
	runWithOwner,
} from 'solid-js'

export const SYSTEM_THEME = 'system'
export const LIGHT_THEME = 'winter'
export const DARK_THEME = 'sunset'
export const OLED_THEME = 'black'
export const THEME_ORDER = [
	SYSTEM_THEME,
	LIGHT_THEME,
	DARK_THEME,
	OLED_THEME,
] as const
const THEME_STORAGE_KEY = 'theme'

const darkThemes = new Set([
	'sunset',
	'dark',
	'synthwave',
	'halloween',
	'forest',
	'aqua',
	'black',
	'luxury',
	'dracula',
	'business',
	'night',
	'coffee',
	'dim',
	'abyss',
])

const validPreferences = new Set<string>([
	SYSTEM_THEME,
	LIGHT_THEME,
	DARK_THEME,
	OLED_THEME,
	...darkThemes,
])

function readSavedTheme(): string | null {
	try {
		const saved = localStorage.getItem(THEME_STORAGE_KEY)
		if (saved && validPreferences.has(saved)) {
			return saved
		}
		return null
	} catch {
		return null
	}
}

function systemPrefersDark(): boolean {
	if (typeof window === 'undefined' || !window.matchMedia) {
		return true
	}
	return window.matchMedia('(prefers-color-scheme: dark)').matches
}

let currentPreference: string = SYSTEM_THEME

const themeState = createRoot(() => {
	const [systemDark, setSystemDark] = createSignal<boolean>(systemPrefersDark())

	/** User-selected theme preference: 'system' | 'winter' | 'sunset' | 'black'. */
	const [themePreference, rawSetThemePreference] =
		createSignal<string>(SYSTEM_THEME)

	const setThemePreference = (next: string) => {
		currentPreference = rawSetThemePreference(next)
	}

	/** Resolved concrete theme applied to `data-theme`: 'winter' | 'sunset' | 'black'. */
	const theme = createMemo<string>(() => {
		if (themePreference() === SYSTEM_THEME) {
			return systemDark() ? DARK_THEME : LIGHT_THEME
		}
		return themePreference()
	})

	const isDarkTheme = createMemo(() => darkThemes.has(theme()))

	return {
		systemDark,
		setSystemDark,
		themePreference,
		setThemePreference,
		theme,
		isDarkTheme,
	}
})

const { setSystemDark, setThemePreference } = themeState
export const { themePreference, theme, isDarkTheme } = themeState

/** Applies a theme preference chosen by the user and remembers it across reloads. */
export function setTheme(next: string): void {
	setThemePreference(next)
	try {
		localStorage.setItem(THEME_STORAGE_KEY, next)
	} catch {
		// storage unavailable: theme still applies for this session
	}
}

/** Cycles System -> Light (winter) -> Dark Grey (sunset) -> Pitch Black (black) -> System. */
export function cycleTheme(): string {
	const currentIndex = THEME_ORDER.indexOf(
		currentPreference as (typeof THEME_ORDER)[number],
	)
	const next =
		THEME_ORDER[
			currentIndex === -1 ? 0 : (currentIndex + 1) % THEME_ORDER.length
		]
	setTheme(next)
	return next
}

/**
 * Resolves the initial theme preference (saved choice, else 'system'), keeps
 * `data-theme` and `data-theme-pref` in sync, and follows OS preference live
 * whenever `themePreference` is `'system'`.
 */
export function initTheme(): () => void {
	if (typeof document === 'undefined') {
		return () => {}
	}
	const root = document.documentElement
	setSystemDark(systemPrefersDark())
	setThemePreference(readSavedTheme() ?? SYSTEM_THEME)

	let disposeRoot: (() => void) | undefined
	runWithOwner(null, () => {
		createRoot((dispose) => {
			disposeRoot = dispose
			createEffect(
				() => [theme(), themePreference()] as const,
				([resolved, pref]) => {
					if (root.getAttribute('data-theme') !== resolved) {
						root.setAttribute('data-theme', resolved)
					}
					if (root.getAttribute('data-theme-pref') !== pref) {
						root.setAttribute('data-theme-pref', pref)
					}
				},
			)
		})
	})

	// Respect external `data-theme` mutations (devtools, tests, other scripts)
	const observer = new MutationObserver(() => {
		const attr = root.getAttribute('data-theme')
		if (attr && attr !== theme()) {
			setThemePreference(attr)
		}
	})
	observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })

	const mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)')
	const handleSystemChange = (e: MediaQueryListEvent) => {
		setSystemDark(e.matches)
	}
	mediaQuery?.addEventListener?.('change', handleSystemChange)

	return () => {
		disposeRoot?.()
		observer.disconnect()
		mediaQuery?.removeEventListener?.('change', handleSystemChange)
	}
}
