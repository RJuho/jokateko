import {
	ChevronLeft,
	ChevronRight,
	Film,
	Image,
	ImageOff,
	Maximize2,
	VideoOff,
	X,
} from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import type { MediaDescriptor } from '../../schemas/models'
import { t, tf } from '../../utils/i18n'
import {
	formatBytes,
	prefersReducedMotion,
	resolveSafeMediaUrl,
} from '../../utils/media'

export interface MediaGalleryProps {
	items?: MediaDescriptor[] | null
	testId?: string
}

function isOutsideRect(e: PointerEvent, el: HTMLElement): boolean {
	const r = el.getBoundingClientRect()
	return (
		e.clientX < r.left
		|| e.clientX > r.right
		|| e.clientY < r.top
		|| e.clientY > r.bottom
	)
}

export function MediaGallery(props: MediaGalleryProps) {
	const [failedIds, setFailedIds] = createSignal<Set<string>>(new Set())
	const [lightboxId, setLightboxId] = createSignal<string | null>(null)
	const [dialogEl, setDialogEl] = createSignal<HTMLDialogElement | undefined>(
		undefined,
	)

	const reducedMotion = prefersReducedMotion()

	const list = createMemo(() => props.items ?? [])

	function markFailed(id: string) {
		setFailedIds((prev) => {
			if (prev.has(id)) return prev
			const next = new Set(prev)
			next.add(id)
			return next
		})
		if (lightboxId() === id) {
			closeLightbox()
		}
	}

	function resolveUrl(media: MediaDescriptor): string | null {
		if (failedIds().has(media.id)) {
			return null
		}
		return resolveSafeMediaUrl(media)
	}

	const availableImages = createMemo(() => {
		const failed = failedIds()
		return list().filter(
			(item) =>
				item.kind === 'image'
				&& !failed.has(item.id)
				&& resolveSafeMediaUrl(item) !== null,
		)
	})

	const activeImageIndex = createMemo(() => {
		const id = lightboxId()
		if (!id) return -1
		return availableImages().findIndex((item) => item.id === id)
	})

	const activeImage = createMemo(() => {
		const idx = activeImageIndex()
		return idx >= 0 ? availableImages()[idx] : null
	})

	function openLightbox(mediaId: string) {
		setLightboxId(mediaId)
	}

	function closeLightbox() {
		const el = dialogEl()
		if (el?.open) {
			el.close()
		}
		setLightboxId(null)
	}

	function stepLightbox(delta: number) {
		const images = availableImages()
		if (images.length <= 1) return
		const idx = activeImageIndex()
		if (idx < 0) return
		const nextIdx = (idx + delta + images.length) % images.length
		setLightboxId(images[nextIdx].id)
	}

	// Sync native <dialog> modal state and keyboard / Safari closedby fallback
	createEffect(
		() => [dialogEl(), activeImage()] as const,
		([el, img]) => {
			if (!el) return
			if (img) {
				if (!el.open && typeof el.showModal === 'function') {
					el.showModal()
				}
			} else if (el.open) {
				el.close()
				return
			}

			if (!img) return

			const handleClose = () => {
				el.returnValue = ''
				setLightboxId(null)
			}

			const handleKeyDown = (e: KeyboardEvent) => {
				if (e.key === 'ArrowLeft') {
					e.preventDefault()
					stepLightbox(-1)
				} else if (e.key === 'ArrowRight') {
					e.preventDefault()
					stepLightbox(1)
				}
			}

			el.addEventListener('close', handleClose)
			el.addEventListener('keydown', handleKeyDown)

			let removeBackdropFallback: (() => void) | undefined
			if (
				typeof HTMLDialogElement !== 'undefined'
				&& !('closedBy' in HTMLDialogElement.prototype)
			) {
				let pressedOutside = false
				const onDown = (e: PointerEvent) => {
					pressedOutside = isOutsideRect(e, el)
				}
				const onUp = (e: PointerEvent) => {
					if (pressedOutside && isOutsideRect(e, el)) {
						el.close()
					}
					pressedOutside = false
				}
				el.addEventListener('pointerdown', onDown)
				el.addEventListener('pointerup', onUp)
				removeBackdropFallback = () => {
					el.removeEventListener('pointerdown', onDown)
					el.removeEventListener('pointerup', onUp)
				}
			}

			return () => {
				el.removeEventListener('close', handleClose)
				el.removeEventListener('keydown', handleKeyDown)
				removeBackdropFallback?.()
			}
		},
	)

	return (
		<Show when={list().length > 0}>
			<div
				class='jk-media-gallery'
				data-testid={props.testId ?? 'media-gallery'}
			>
				<For each={list()} keyed={(m) => m.id}>
					{(media) => {
						const url = createMemo(() => resolveUrl(media()))
						const isAutoplayLoop = createMemo(
							() => media().play_type === 'autoplay-loop',
						)

						return (
							<Show
								when={url()}
								fallback={
									<div
										class='jk-media-fallback'
										data-testid='media-unavailable-card'
										data-media-id={media().id}
										data-media-kind={media().kind}
									>
										<div class='jk-media-fallback-head'>
											<Show
												when={media().kind === 'video'}
												fallback={
													<ImageOff
														class='jk-icon-md jk-media-fallback-icon'
														aria-hidden='true'
													/>
												}
											>
												<VideoOff
													class='jk-icon-md jk-media-fallback-icon'
													aria-hidden='true'
												/>
											</Show>
											<span
												class='jk-badge'
												data-variant='ghost'
												data-size='xs'
											>
												{t('decision_media_unavailable')}
											</span>
										</div>
										<p class='jk-media-fallback-alt'>{media().alt}</p>
										<p class='jk-media-fallback-hint'>
											{t('decision_media_unavailable_hint')}
										</p>
										<div class='jk-media-fallback-meta jk-mono'>
											<span class='jk-truncate'>{media().filename}</span>
											<span>{media().mime}</span>
											<span>{formatBytes(media().size)}</span>
										</div>
									</div>
								}
							>
								{(resolvedUrl) => (
									<figure class='jk-media-card' data-media-id={media().id}>
										<Show
											when={media().kind === 'image'}
											fallback={
												<div class='jk-media-video-wrap'>
													<video
														class='jk-media-video'
														data-testid='media-video'
														data-media-id={media().id}
														data-play-type={
															isAutoplayLoop() ? 'autoplay-loop' : 'normal'
														}
														controls
														playsinline
														muted={isAutoplayLoop()}
														loop={isAutoplayLoop()}
														autoplay={isAutoplayLoop() && !reducedMotion}
														preload='metadata'
														aria-label={media().alt}
														src={resolvedUrl()}
														onError={() => markFailed(media().id)}
													/>
													<Show when={isAutoplayLoop()}>
														<span
															class='jk-badge jk-media-autoplay-badge'
															data-variant='ghost'
															data-size='xs'
															data-testid='media-video-autoplay-badge'
														>
															<Film class='jk-icon-xs' aria-hidden='true' />
															<span>{t('decision_media_autoplay_badge')}</span>
														</span>
													</Show>
												</div>
											}
										>
											<button
												type='button'
												class='jk-media-thumb-btn'
												data-testid='media-image-thumb'
												data-media-id={media().id}
												onClick={() => openLightbox(media().id)}
												title={t('decision_media_open_lightbox')}
											>
												<img
													class='jk-media-img'
													src={resolvedUrl()}
													alt={media().alt}
													loading='lazy'
													onError={() => markFailed(media().id)}
												/>
												<span class='jk-media-expand-chip' aria-hidden='true'>
													<Maximize2 class='jk-icon-xs' />
												</span>
											</button>
										</Show>

										<figcaption class='jk-media-caption'>
											<span class='jk-media-caption-alt'>
												<Show
													when={media().kind === 'video'}
													fallback={
														<Image
															class='jk-icon-xs jk-subtle jk-shrink-0'
															aria-hidden='true'
														/>
													}
												>
													<Film
														class='jk-icon-xs jk-subtle jk-shrink-0'
														aria-hidden='true'
													/>
												</Show>
												<span>{media().alt}</span>
											</span>
											<span class='jk-media-caption-meta jk-mono'>
												<span>{media().filename}</span>
												<span>{formatBytes(media().size)}</span>
											</span>
										</figcaption>
									</figure>
								)}
							</Show>
						)
					}}
				</For>

				{/* Native <dialog> Lightbox for available images */}
				<Show when={activeImage()}>
					{(img) => {
						const imgUrl = createMemo(() => resolveUrl(img()))
						const totalImages = () => availableImages().length
						const currentNum = () => activeImageIndex() + 1

						return (
							<dialog
								ref={setDialogEl}
								class='jk-dialog jk-media-lightbox'
								data-size='full'
								data-testid='media-lightbox'
								aria-label={tf('arial_media_lightbox', { alt: img().alt })}
								{...({ closedby: 'any' } as Record<string, string>)}
							>
								<div class='jk-dialog-box jk-media-lightbox-box'>
									<div class='jk-modal-topbar'>
										<div class='jk-media-lightbox-title'>
											<span class='jk-truncate'>{img().filename}</span>
											<Show when={totalImages() > 1}>
												<span
													class='jk-badge jk-mono'
													data-variant='ghost'
													data-size='xs'
												>
													{`${currentNum()} / ${totalImages()}`}
												</span>
											</Show>
										</div>
										<div class='jk-media-lightbox-actions'>
											<Show when={totalImages() > 1}>
												<button
													type='button'
													class='jk-modal-win-btn jk-glass-cell'
													onClick={() => stepLightbox(-1)}
													aria-label={t('arial_media_prev')}
													title={t('arial_media_prev')}
													data-testid='media-lightbox-prev'
												>
													<ChevronLeft class='jk-icon-md' aria-hidden='true' />
												</button>
												<button
													type='button'
													class='jk-modal-win-btn jk-glass-cell'
													onClick={() => stepLightbox(1)}
													aria-label={t('arial_media_next')}
													title={t('arial_media_next')}
													data-testid='media-lightbox-next'
												>
													<ChevronRight class='jk-icon-md' aria-hidden='true' />
												</button>
											</Show>
											<button
												type='button'
												class='jk-modal-win-btn jk-glass-cell'
												onClick={closeLightbox}
												aria-label={t('arial_close_lightbox')}
												title={t('arial_close_lightbox')}
												data-testid='media-lightbox-close'
											>
												<X class='jk-icon-md' aria-hidden='true' />
											</button>
										</div>
									</div>

									<div class='jk-media-lightbox-stage'>
										<Show when={imgUrl()}>
											{(src) => (
												<img
													class='jk-media-lightbox-img'
													src={src()}
													alt={img().alt}
													onError={() => markFailed(img().id)}
												/>
											)}
										</Show>
									</div>

									<div class='jk-media-lightbox-caption'>
										<p class='jk-media-lightbox-alt'>{img().alt}</p>
										<span class='jk-mono jk-subtle'>
											{`${img().filename} · ${formatBytes(img().size)}`}
										</span>
									</div>
								</div>
							</dialog>
						)
					}}
				</Show>
			</div>
		</Show>
	)
}
