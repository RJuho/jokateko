import { createHttpTransport } from './httpTransport'
import type { JokatekoTransport } from './types'

let activeTransport: JokatekoTransport | null = null

export function getTransport(): JokatekoTransport {
	if (!activeTransport) {
		activeTransport = createHttpTransport()
	}
	return activeTransport
}

export function setTransport(transport: JokatekoTransport): void {
	activeTransport = transport
}

export function resetTransport(): void {
	activeTransport = null
}
