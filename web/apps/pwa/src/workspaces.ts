import * as v from 'valibot'
import { validateAuthCode } from './transport/crypto'

const STORAGE_KEY = 'jokateko.pwa.workspaces.v1'
const MAX_SAVED_WORKSPACES = 12

export const SavedWorkspaceSchema = v.object({
	id: v.pipe(v.string(), v.nonEmpty()),
	name: v.pipe(v.string(), v.nonEmpty()),
	authCode: v.pipe(v.string(), v.check(validateAuthCode)),
	signalingUrl: v.optional(v.string(), ''),
	lastConnectedAt: v.string(),
})

const SavedWorkspacesListSchema = v.array(SavedWorkspaceSchema)

export type SavedWorkspace = v.InferOutput<typeof SavedWorkspaceSchema>

export interface StorageLike {
	getItem(key: string): string | null
	setItem(key: string, value: string): void
}

function defaultStorage(): StorageLike | null {
	try {
		if (typeof globalThis.localStorage !== 'undefined') {
			return globalThis.localStorage
		}
	} catch {
		// localStorage unavailable or blocked
	}
	return null
}

export function loadSavedWorkspaces(
	storage: StorageLike | null = defaultStorage(),
): SavedWorkspace[] {
	if (!storage) return []
	try {
		const raw = storage.getItem(STORAGE_KEY)
		if (!raw) return []
		const parsed = v.safeParse(SavedWorkspacesListSchema, JSON.parse(raw))
		return parsed.success ? parsed.output : []
	} catch {
		return []
	}
}

export function saveWorkspace(
	input: Omit<SavedWorkspace, 'id' | 'lastConnectedAt'>,
	storage: StorageLike | null = defaultStorage(),
): SavedWorkspace[] {
	const existing = loadSavedWorkspaces(storage)
	const id = `${input.signalingUrl.trim()}|${input.authCode.slice(0, 12)}`
	const entry: SavedWorkspace = {
		id,
		name: input.name.trim() || 'Jokateko Workspace',
		authCode: input.authCode.trim(),
		signalingUrl: input.signalingUrl.trim(),
		lastConnectedAt: new Date().toISOString(),
	}
	const filtered = existing.filter(
		(w) => w.id !== id && w.authCode !== entry.authCode,
	)
	const next = [entry, ...filtered].slice(0, MAX_SAVED_WORKSPACES)
	if (storage) {
		try {
			storage.setItem(STORAGE_KEY, JSON.stringify(next))
		} catch {
			// Ignore quota errors
		}
	}
	return next
}

export function removeWorkspace(
	id: string,
	storage: StorageLike | null = defaultStorage(),
): SavedWorkspace[] {
	const next = loadSavedWorkspaces(storage).filter((w) => w.id !== id)
	if (storage) {
		try {
			storage.setItem(STORAGE_KEY, JSON.stringify(next))
		} catch {
			// Ignore quota errors
		}
	}
	return next
}
