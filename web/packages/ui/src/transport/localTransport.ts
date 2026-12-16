import { assertValidMediaId } from './mediaId'
import type {
	JokatekoTransport,
	MediaUploadHandle,
	TransportResponse,
} from './types'

function createLocalTransport(
	mode: 'static' | 'client',
	mediaBasePath = './media',
): JokatekoTransport {
	const normalizedBase = mediaBasePath.replace(/\/+$/, '')

	return {
		mode,

		async request<T = unknown>(): Promise<TransportResponse<T>> {
			return {
				ok: false,
				status: 501,
				data: {
					error: `Requests are not supported in ${mode} mode`,
				} as T,
			}
		},

		subscribe(): () => void {
			return () => {}
		},

		resolveMediaUrl(mediaId: string): string {
			const encoded = encodeURIComponent(assertValidMediaId(mediaId))
			return normalizedBase ? `${normalizedBase}/${encoded}` : encoded
		},

		uploadMedia(_file: File | Blob, _filename: string): MediaUploadHandle {
			return {
				progress: () => 0,
				abort: () => {},
				done: Promise.reject(
					new Error(`Media upload is not supported in ${mode} mode`),
				),
			}
		},
	}
}

export function createStaticTransport(
	mediaBasePath?: string,
): JokatekoTransport {
	return createLocalTransport('static', mediaBasePath)
}

export function createClientTransport(
	mediaBasePath?: string,
): JokatekoTransport {
	return createLocalTransport('client', mediaBasePath)
}
