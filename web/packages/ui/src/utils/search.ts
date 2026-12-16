export interface SearchableOption {
	id?: string
	label?: string
	description?: string
}

export interface Searchable {
	id: string
	title: string
	summary?: string
	body?: string
	question?: string
	answer?: string
	options?: SearchableOption[]
	tags?: string[]
}

/** Normalizes raw user input into the form expected by matchesQuery. */
export function normalizeQuery(query: string): string {
	return query.trim().toLowerCase()
}

/**
 * Case-insensitive match over id, title, summary, body, decision question/answer/options, and tags.
 * `normalizedQuery` must come from normalizeQuery; an empty query matches everything.
 */
export function matchesQuery(
	item: Searchable,
	normalizedQuery: string,
): boolean {
	if (normalizedQuery === '') {
		return true
	}
	return (
		item.title.toLowerCase().includes(normalizedQuery)
		|| item.id.toLowerCase().includes(normalizedQuery)
		|| (item.summary || '').toLowerCase().includes(normalizedQuery)
		|| (item.body || '').toLowerCase().includes(normalizedQuery)
		|| (item.question || '').toLowerCase().includes(normalizedQuery)
		|| (item.answer || '').toLowerCase().includes(normalizedQuery)
		|| (item.options?.some(
			(opt) =>
				(opt.label || '').toLowerCase().includes(normalizedQuery)
				|| (opt.description || '').toLowerCase().includes(normalizedQuery),
		)
			?? false)
		|| (item.tags?.some((t) => t.toLowerCase().includes(normalizedQuery))
			?? false)
	)
}
