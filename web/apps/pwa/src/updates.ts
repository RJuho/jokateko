import { createSignal } from 'solid-js'

/** 1 hour periodic update check cadence per `pwa-automatic-updates-and-reload-policy`. */
export const UPDATE_CHECK_INTERVAL_MS = 3_600_000

export interface UpdateSchedulerDeps {
	checkUpdate: () => unknown
	now?: () => number
	setIntervalFn?: (fn: () => void, ms: number) => unknown
	clearIntervalFn?: (id: unknown) => void
	intervalMs?: number
}

export interface UpdateScheduler {
	start(): void
	onVisibilityChange(visible: boolean): void
	checkNow(): void
	getLastCheckedAt(): number
	stop(): void
}

/**
 * Pure, deterministic scheduler enforcing:
 * 1. Immediate update check on startup
 * 2. Periodic check every 1 hour (3,600,000 ms)
 * 3. Resume check on tab visibility when >= 1 hour has elapsed since the last check
 */
export function createUpdateScheduler(
	deps: UpdateSchedulerDeps,
): UpdateScheduler {
	const now = deps.now ?? (() => Date.now())
	const intervalMs = deps.intervalMs ?? UPDATE_CHECK_INTERVAL_MS
	const setIntervalFn =
		deps.setIntervalFn ?? ((fn, ms) => globalThis.setInterval(fn, ms))
	const clearIntervalFn =
		deps.clearIntervalFn
		?? ((id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>))

	let lastCheckedAt = 0
	let timerId: unknown = null
	let running = false

	const checkNow = () => {
		lastCheckedAt = now()
		try {
			const res = deps.checkUpdate()
			if (res && typeof (res as Promise<void>).catch === 'function') {
				void (res as Promise<void>).catch(() => {
					// Ignore transient offline check failures
				})
			}
		} catch {
			// Ignore transient offline check failures
		}
	}

	return {
		start() {
			if (running) return
			running = true
			checkNow()
			timerId = setIntervalFn(() => {
				if (running) checkNow()
			}, intervalMs)
		},
		onVisibilityChange(visible: boolean) {
			if (!running || !visible) return
			if (now() - lastCheckedAt >= intervalMs) {
				checkNow()
			}
		},
		checkNow,
		getLastCheckedAt() {
			return lastCheckedAt
		},
		stop() {
			running = false
			if (timerId !== null) {
				clearIntervalFn(timerId)
				timerId = null
			}
		},
	}
}

export interface PwaUpdateController {
	updateAvailable: () => boolean
	applyUpdate: () => void
	getRegistration: () => ServiceWorkerRegistration | null
	dispose: () => void
}

/**
 * Registers the PWA Service Worker (`/sw.js`) with prompted reload policy
 * (`registerType: 'prompt'`) and tracks waiting workers without ever silently
 * reloading mid-edit.
 */
export function initPwaUpdates(): PwaUpdateController {
	const [updateAvailable, setUpdateAvailable] = createSignal(false)
	let registration: ServiceWorkerRegistration | null = null
	let waitingWorker: ServiceWorker | null = null
	let reloading = false
	let disposed = false
	let scheduler: UpdateScheduler | null = null
	let cleanupListeners: (() => void) | null = null

	const markWaiting = (worker: ServiceWorker | null) => {
		if (!worker || disposed) return
		waitingWorker = worker
		setUpdateAvailable(true)
	}

	const watchInstalling = (worker: ServiceWorker | null) => {
		if (!worker) return
		const onStateChange = () => {
			if (worker.state === 'installed' && navigator.serviceWorker.controller) {
				markWaiting(worker)
			}
		}
		worker.addEventListener('statechange', onStateChange)
	}

	const applyUpdate = () => {
		if (reloading) return
		const target = waitingWorker ?? registration?.waiting ?? null
		if (!target) {
			return
		}
		reloading = true
		const onControllerChange = () => {
			navigator.serviceWorker.removeEventListener(
				'controllerchange',
				onControllerChange,
			)
			window.location.reload()
		}
		navigator.serviceWorker.addEventListener(
			'controllerchange',
			onControllerChange,
		)
		target.postMessage({ type: 'SKIP_WAITING' })
	}

	if (
		typeof window !== 'undefined'
		&& typeof navigator !== 'undefined'
		&& 'serviceWorker' in navigator
	) {
		void navigator.serviceWorker
			.register('/sw.js', { scope: '/' })
			.then((reg) => {
				if (disposed) return
				registration = reg

				if (reg.waiting && navigator.serviceWorker.controller) {
					markWaiting(reg.waiting)
				}

				const onUpdateFound = () => {
					watchInstalling(reg.installing)
				}
				reg.addEventListener('updatefound', onUpdateFound)

				scheduler = createUpdateScheduler({
					checkUpdate: () => reg.update(),
				})
				scheduler.start()

				const onVisibility = () => {
					scheduler?.onVisibilityChange(document.visibilityState === 'visible')
				}
				document.addEventListener('visibilitychange', onVisibility)

				cleanupListeners = () => {
					reg.removeEventListener('updatefound', onUpdateFound)
					document.removeEventListener('visibilitychange', onVisibility)
					scheduler?.stop()
				}
			})
			.catch(() => {
				// Registration unavailable (e.g. insecure origin or disabled SW)
			})
	}

	return {
		updateAvailable,
		applyUpdate,
		getRegistration: () => registration,
		dispose() {
			disposed = true
			cleanupListeners?.()
			cleanupListeners = null
		},
	}
}
