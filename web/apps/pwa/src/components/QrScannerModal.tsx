import { Modal } from '@jokateko/ui'
import { CameraOff, ScanLine, X } from '@lucide/solid'
import { createEffect, createSignal, Show } from 'solid-js'

interface BarcodeDetectorLike {
	detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>
}

type BarcodeDetectorCtor = new (options?: {
	formats?: string[]
}) => BarcodeDetectorLike

export interface QrScannerModalProps {
	open: boolean
	onClose: () => void
	onDetected: (rawValue: string) => void
}

function getBarcodeDetectorCtor(): BarcodeDetectorCtor | null {
	const ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor })
		.BarcodeDetector
	return typeof ctor === 'function' ? ctor : null
}

/**
 * Native modal QR camera scanner using the browser's `BarcodeDetector` API
 * when supported, with a clean fallback hint on unsupported browsers.
 */
export function QrScannerModal(props: QrScannerModalProps) {
	const [mounted, setMounted] = createSignal(false)
	const [statusMsg, setStatusMsg] = createSignal('')
	const [cameraReady, setCameraReady] = createSignal(false)
	const [unsupported, setUnsupported] = createSignal(false)

	let videoEl: HTMLVideoElement | undefined

	createEffect(
		() => props.open,
		(open) => {
			if (!open) {
				setCameraReady(false)
				return
			}
			setMounted(true)
			setStatusMsg('')
			setUnsupported(false)

			const Detector = getBarcodeDetectorCtor()
			const hasCamera =
				typeof navigator !== 'undefined'
				&& Boolean(navigator.mediaDevices?.getUserMedia)

			if (!Detector || !hasCamera) {
				setUnsupported(true)
				setStatusMsg(
					'In-browser QR scanning is not available in this browser. Point your phone camera directly at the QR code to open the pairing link, or paste the authentication code below.',
				)
				return
			}

			let stopped = false
			let stream: MediaStream | null = null
			let rafId = 0

			const stopMedia = () => {
				stopped = true
				if (rafId) {
					cancelAnimationFrame(rafId)
					rafId = 0
				}
				if (stream) {
					for (const track of stream.getTracks()) {
						track.stop()
					}
					stream = null
				}
				if (videoEl) {
					videoEl.srcObject = null
				}
				setCameraReady(false)
			}

			void (async () => {
				try {
					const detector = new Detector({ formats: ['qr_code'] })
					stream = await navigator.mediaDevices.getUserMedia({
						video: { facingMode: { ideal: 'environment' } },
						audio: false,
					})
					if (stopped) {
						stopMedia()
						return
					}
					if (videoEl) {
						videoEl.srcObject = stream
						await videoEl.play()
					}
					setCameraReady(true)

					const scanFrame = async () => {
						if (stopped || !videoEl) return
						if (videoEl.readyState >= 2) {
							try {
								const codes = await detector.detect(videoEl)
								const hit = codes.find((c) => c.rawValue)?.rawValue
								if (hit) {
									stopMedia()
									props.onDetected(hit)
									props.onClose()
									return
								}
							} catch {
								// Ignore transient frame decode error
							}
						}
						if (!stopped) {
							rafId = requestAnimationFrame(() => {
								void scanFrame()
							})
						}
					}
					rafId = requestAnimationFrame(() => {
						void scanFrame()
					})
				} catch (err) {
					if (!stopped) {
						setStatusMsg(
							err instanceof Error
								? `Camera access unavailable: ${err.message}`
								: 'Camera access unavailable.',
						)
					}
					stopMedia()
				}
			})()

			return () => {
				stopMedia()
			}
		},
	)

	return (
		<Show when={props.open || mounted()}>
			<Modal
				open={props.open}
				onClose={props.onClose}
				onExited={() => {
					if (!props.open) setMounted(false)
				}}
				size='sm'
				mobileSheet
				testId='pwa-qr-scanner-modal'
				ariaLabel='Scan Jokateko pairing QR code'
			>
				<div class='jk-modal-topbar'>
					<h2 class='jk-modal-topbar-title'>Scan Pairing QR Code</h2>
					<button
						type='button'
						onClick={() => props.onClose()}
						class='jk-modal-win-btn jk-glass-cell'
						aria-label='Close QR scanner'
						data-testid='pwa-qr-scanner-close'
					>
						<X class='jk-icon-md' aria-hidden='true' />
					</button>
				</div>

				<div class='jk-dialog-body jk-modal-grid-body'>
					<Show
						when={!unsupported()}
						fallback={
							<div
								class='jk-modal-band jk-pwa-scanner-fallback'
								data-testid='pwa-qr-scanner-fallback'
							>
								<CameraOff class='jk-icon-lg jk-subtle' aria-hidden='true' />
								<p class='jk-muted'>{statusMsg()}</p>
							</div>
						}
					>
						<div class='jk-pwa-scanner-viewport'>
							<video
								ref={(el) => {
									videoEl = el
								}}
								class='jk-pwa-scanner-video'
								muted
								playsinline
							/>
							<div class='jk-pwa-scanner-reticle' aria-hidden='true'>
								<ScanLine class='jk-icon-lg' />
							</div>
						</div>
						<Show when={statusMsg()}>
							{(msg) => (
								<div class='jk-modal-band' role='status'>
									<p class='jk-muted'>{msg()}</p>
								</div>
							)}
						</Show>
						<Show when={cameraReady() && !statusMsg()}>
							<div class='jk-modal-band'>
								<p class='jk-field-hint'>
									Point the camera at the QR code shown in your local Jokateko
									daemon.
								</p>
							</div>
						</Show>
					</Show>
				</div>

				<div class='jk-task-detail-footer' data-justify='end'>
					<button
						type='button'
						onClick={() => props.onClose()}
						class='jk-modal-footer-btn jk-modal-footer-primary jk-glass-cell'
						data-testid='pwa-qr-scanner-cancel'
					>
						Close
					</button>
				</div>
			</Modal>
		</Show>
	)
}
