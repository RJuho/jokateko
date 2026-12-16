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
}

export interface MediaUploadHandle {
	progress: () => number
	abort: () => void
	done: Promise<MediaDescriptor>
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
	uploadMedia(file: File | Blob, filename: string): MediaUploadHandle
}
