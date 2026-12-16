export type TransportMode = 'live' | 'p2p' | 'static' | 'client'

export interface TransportResponse<T = unknown> {
	ok: boolean
	status: number
	data: T
}

export interface MediaDescriptor {
	id: string
	kind: 'image' | 'video'
	mime: string
	filename: string
	size: number
	sha256: string
	alt: string
	play_type?: 'normal' | 'autoplay-loop'
	source_path?: string
	available: boolean
}

export interface JokatekoTransport {
	readonly mode: TransportMode
	request<T = unknown>(
		method: 'GET' | 'POST' | 'PUT' | 'DELETE',
		path: string,
		body?: unknown,
		signal?: AbortSignal,
	): Promise<TransportResponse<T>>
	subscribe(
		onEvent: (type: string, payload: unknown) => void,
		onStatus: (connected: boolean) => void,
		onReconnect: () => void,
	): () => void
	resolveMediaUrl(mediaId: string): string
}
