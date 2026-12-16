import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { flush } from 'solid-js'
import { setConfig } from '../state/store'
import { defaultTranslations, t, tf, tParts, uiLocale } from './i18n'

function parseTranslationsSection(tomlText: string): Record<string, string> {
	const result: Record<string, string> = {}
	let inSection = false

	for (const rawLine of tomlText.split(/\r?\n/)) {
		const line = rawLine.trim()
		if (line === '' || line.startsWith('#')) {
			continue
		}
		if (line.startsWith('[')) {
			inSection = line === '[translations]'
			continue
		}
		if (!inSection) {
			continue
		}
		const match =
			/^([A-Za-z0-9_-]+)\s*=\s*("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/.exec(line)
		if (!match) {
			throw new Error(`Unsupported line in [translations]: ${line}`)
		}
		result[match[1]] = JSON.parse(match[2]) as string
	}

	return result
}

describe('i18n Translations System', () => {
	it('returns default English translation when translations config is undefined or empty', () => {
		setConfig((prev) => ({
			...prev,
			translations: undefined,
		}))
		flush()

		assert.equal(t('board'), 'Board')
		assert.equal(t('strategies'), 'Strategies')
		assert.equal(t('glossary'), 'Glossary')
		assert.equal(t('search'), 'Search')
		assert.equal(t('tasks'), 'tasks')
		assert.equal(t('architectural_strategies'), 'Architectural Strategies')
		assert.equal(
			t('strategies_subtitle'),
			'Tiered guidelines and system design rules using progressive disclosure',
		)
		assert.equal(t('tiers'), 'Tiers')
		assert.equal(t('all_tiers'), 'All Tiers')
		assert.equal(t('project_glossary'), 'Project Glossary')
		assert.equal(
			t('glossary_subtitle'),
			'Standardized domain definitions and terminology dictionary',
		)
		assert.equal(t('footer_text'), 'Build with ❤️ in 🇪🇺 with 🤖')
	})

	it('returns configured translation when provided in config.translations', () => {
		setConfig((prev) => ({
			...prev,
			translations: {
				board: 'Taulu',
				strategies: 'Strategiat',
				glossary: 'Sanasto',
				search: 'Etsi',
				tasks: 'askaretta',
				footer_text: 'Rakennettu rakkaudella',
				arial_main_nav: 'Päänavigaatio',
			},
		}))
		flush()

		assert.equal(t('board'), 'Taulu')
		assert.equal(t('strategies'), 'Strategiat')
		assert.equal(t('glossary'), 'Sanasto')
		assert.equal(t('search'), 'Etsi')
		assert.equal(t('tasks'), 'askaretta')
		assert.equal(t('footer_text'), 'Rakennettu rakkaudella')
		assert.equal(t('arial_main_nav'), 'Päänavigaatio')

		// Untranslated keys should still fall back to English
		assert.equal(t('architectural_strategies'), 'Architectural Strategies')
		assert.equal(t('tiers'), 'Tiers')
		assert.equal(t('all_tiers'), 'All Tiers')
	})

	it('supports all arial aria keys with English defaults', () => {
		setConfig((prev) => ({
			...prev,
			translations: undefined,
		}))
		flush()

		assert.equal(t('arial_main_nav'), 'Main Navigation')
		assert.equal(t('arial_mobile_nav'), 'Mobile Navigation')
		assert.equal(t('arial_mobile_menu'), 'Mobile navigation menu')
		assert.equal(t('arial_open_menu'), 'Open menu')
		assert.equal(t('arial_close_menu'), 'Close menu')
		assert.equal(t('arial_search'), 'Site search')
		assert.equal(
			t('arial_search_input'),
			'Search tasks, milestones, strategies, and glossary',
		)
		assert.equal(t('arial_search_results'), 'Search results')
		assert.equal(t('arial_theme_toggle'), 'Toggle light and dark theme')
		assert.equal(t('arial_theme_dark'), 'Toggle dark theme')
		assert.equal(t('arial_theme_light_label'), 'Light theme')
		assert.equal(t('arial_theme_dark_label'), 'Dark theme')
		assert.equal(t('arial_filter_tasks'), 'Filter tasks')
		assert.equal(t('arial_filter_by_priority'), 'Filter by priority')
		assert.equal(t('arial_filter_by_tags'), 'Filter by tags')
		assert.equal(t('arial_reset_all_filters'), 'Reset all filters')
		assert.equal(t('arial_column_quick_nav'), 'Column quick navigation')
		assert.equal(t('arial_kanban_columns'), 'Kanban columns')
		assert.equal(t('arial_milestones_roadmap'), 'Milestones roadmap')
		assert.equal(t('arial_footer'), 'Application footer')
		assert.equal(t('arial_github_repo'), 'Jokateko GitHub repository')
	})

	it('returns fallback parameter if key is unknown and fallback is supplied', () => {
		assert.equal(t('non_existent_key', 'Custom Fallback'), 'Custom Fallback')
	})

	it('provides English defaults for modal strings', () => {
		setConfig((prev) => ({ ...prev, translations: undefined }))
		flush()

		assert.equal(t('task_edit'), 'Edit Task')
		assert.equal(t('task_create_new'), 'Create New Task')
		assert.equal(t('task_title_required'), 'Title is required')
		assert.equal(
			t('task_edit_body_placeholder'),
			'## Acceptance Criteria\n- [ ] Criterion 1\n- [ ] Criterion 2',
		)
		assert.equal(t('column_policies'), 'Column Policies')
		assert.equal(t('about_tab_licenses'), 'Open Source Licenses')
		assert.equal(t('arial_close_modal'), 'Close modal')
		assert.equal(t('cancel'), 'Cancel')
	})

	it('lets config.translations override modal strings', () => {
		setConfig((prev) => ({
			...prev,
			translations: {
				task_edit: 'Muokkaa tehtävää',
				arial_close_modal: 'Sulje',
				task_dependencies_count: 'Riippuvuudet: {count}',
			},
		}))
		flush()

		assert.equal(t('task_edit'), 'Muokkaa tehtävää')
		assert.equal(t('arial_close_modal'), 'Sulje')
		assert.equal(tf('task_dependencies_count', { count: 3 }), 'Riippuvuudet: 3')
		assert.equal(t('task_create'), 'Create Task')
	})
})

describe('i18n interpolation', () => {
	it('tf fills {name} placeholders in the default text', () => {
		setConfig((prev) => ({ ...prev, translations: undefined }))
		flush()

		assert.equal(
			tf('arial_task_details', { title: 'Fix login' }),
			'Task Details: Fix login',
		)
		assert.equal(
			tf('task_criteria_done', { completed: 2, total: 5 }),
			'2 / 5 done',
		)
	})

	it('tf follows the word order of a configured translation', () => {
		setConfig((prev) => ({
			...prev,
			translations: { task_column_badge: '{column} -sarake' },
		}))
		flush()

		assert.equal(
			tf('task_column_badge', { column: 'Valmis' }),
			'Valmis -sarake',
		)
	})

	it('tf keeps placeholders that have no value', () => {
		setConfig((prev) => ({ ...prev, translations: undefined }))
		flush()

		assert.equal(tf('task_criteria_done', { completed: 1 }), '1 / {total} done')
	})

	it('tParts places non-string values between text segments', () => {
		setConfig((prev) => ({ ...prev, translations: undefined }))
		flush()
		const node = { node: true }

		assert.deepEqual(tParts('column_assigned_text', { handler: node }), [
			'Tasks in this column are designated for handling by ',
			node,
			'.',
		])
	})
})

describe('screen-reader labels', () => {
	it('fills placeholders in the English defaults', () => {
		setConfig((prev) => ({ ...prev, translations: undefined }))
		flush()

		assert.equal(
			tf('arial_calendar_day', { day: 'Mon', date: 5, count: 2 }),
			'Mon 5 (2 tasks)',
		)
		assert.equal(
			tf('arial_open_task', { title: 'Fix', priority: 'high' }),
			'Open task: Fix, Priority: high',
		)
		assert.equal(
			tf('arial_target_overdue_title', { date: '2026-09-01' }),
			'Target: 2026-09-01 (Overdue)',
		)
		assert.equal(
			t('arial_dismiss_schema_warning'),
			'Dismiss schema warning banner',
		)
	})

	it('can be translated with a different word order', () => {
		setConfig((prev) => ({
			...prev,
			translations: { arial_scroll_to_column: '{count} tehtävää: {name}' },
		}))
		flush()

		assert.equal(
			tf('arial_scroll_to_column', { name: 'Valmis', count: 3 }),
			'3 tehtävää: Valmis',
		)
	})

	it('has no hard-coded English labels left in components', () => {
		const dirs = [
			{ label: 'components', url: new URL('../components/', import.meta.url) },
			{ label: 'ui', url: new URL('../ui/', import.meta.url) },
		]
		// aria-label/title/alt given as a non-empty string literal or template literal,
		// or an SVG <title> with literal text (empty alt='' is valid for decorative images)
		const literal = /(aria-label|title|alt)=('[^']+|"[^"]+|\{`)|<title>[A-Za-z]/
		const offenders = dirs.flatMap(({ label, url }) => {
			const files = readdirSync(url, {
				recursive: true,
				encoding: 'utf8',
			}).filter((f) => f.endsWith('.tsx'))
			return files.flatMap((f) =>
				readFileSync(new URL(f, url), 'utf8')
					.split('\n')
					.map((line, i) => ({
						line: line.trim(),
						at: `${label}/${f}:${i + 1}`,
					}))
					.filter(({ line }) => literal.test(line))
					.map(({ at, line }) => `${at} ${line}`),
			)
		})
		assert.deepEqual(offenders, [])
	})
})

describe('uiLocale', () => {
	const withLocale = (locale?: string) => {
		setConfig((prev) => ({
			...prev,
			project: { ...prev.project, locale },
		}))
		flush()
	}

	it('is undefined (browser locale) when the project locale is unset or blank', () => {
		withLocale(undefined)
		assert.equal(uiLocale(), undefined)
		withLocale('  ')
		assert.equal(uiLocale(), undefined)
	})

	it('returns the canonical form of a valid tag', () => {
		withLocale('fi-fi')
		assert.equal(uiLocale(), 'fi-FI')
		withLocale(' en-GB ')
		assert.equal(uiLocale(), 'en-GB')
	})

	it('falls back to the browser locale for an invalid tag', () => {
		withLocale('fi_FI')
		assert.equal(uiLocale(), undefined)
		withLocale(undefined)
	})
})

describe('default.toml parity', () => {
	const translations = parseTranslationsSection(
		readFileSync(
			new URL('../../../../../internal/config/default.toml', import.meta.url),
			'utf8',
		),
	)

	it('declares exactly the keys of defaultTranslations', () => {
		assert.deepEqual(
			Object.keys(translations).sort(),
			Object.keys(defaultTranslations).sort(),
		)
	})

	it('uses the same English defaults', () => {
		assert.deepEqual(translations, { ...defaultTranslations })
	})
})
