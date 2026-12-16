import { Check, Sparkles } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import type { Decision } from '../../schemas/models'
import { answerDecision, mode, updateDecisionStatus } from '../../state/store'
import { isDarkTheme } from '../../state/theme'
import { getTransport } from '../../transport'
import { MarkdownContent } from '../../ui/MarkdownContent'
import { t } from '../../utils/i18n'
import { extractMermaidBlocks } from '../../utils/media'
import { renderMermaidDiagrams } from '../../utils/mermaid'
import { mermaidSource } from '../../utils/mermaidLoader'
import { MediaGallery } from './MediaGallery'

export interface DecisionComposerProps {
	decision: Decision
}

export function DecisionComposer(props: DecisionComposerProps) {
	const [selectedOptions, setSelectedOptions] = createSignal<string[]>([])
	const [comment, setComment] = createSignal('')
	const [editorTab, setEditorTab] = createSignal<'write' | 'preview'>('write')
	const [isSubmitting, setIsSubmitting] = createSignal(false)
	const [isDismissing, setIsDismissing] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)
	const [previewEl, setPreviewEl] = createSignal<HTMLDivElement | undefined>(
		undefined,
	)

	const isStaticMode = createMemo(
		() => getTransport().mode === 'static' || mode() === 'static',
	)
	const isInteractiveStatus = createMemo(
		() =>
			props.decision.status === 'pending'
			|| props.decision.status === 'answered',
	)
	const canCompose = createMemo(() => !isStaticMode() && isInteractiveStatus())

	const hasOptions = createMemo(() =>
		Boolean(props.decision.options && props.decision.options.length > 0),
	)
	const isMultiSelect = createMemo(
		() => props.decision.selection_mode === 'multi',
	)
	const allowsSelection = createMemo(
		() => hasOptions() && props.decision.selection_mode !== 'none',
	)

	const isMermaidActive = createMemo(
		() => typeof document !== 'undefined' && mermaidSource() !== 'none',
	)

	const mermaidBlocks = createMemo(() => extractMermaidBlocks(comment()))

	// Sync draft selections and comment when switching decisions or receiving server updates
	let lastDecisionKey = ''
	createEffect(
		() =>
			[
				props.decision.id,
				props.decision.status,
				props.decision.answered_at ?? '',
				(props.decision.selected_options ?? []).join('\0'),
				props.decision.answer ?? '',
			] as const,
		([id, status, answeredAt, selectedKey, answer]) => {
			const key = `${id}\0${status}\0${answeredAt}\0${selectedKey}\0${answer}`
			if (key === lastDecisionKey) return
			lastDecisionKey = key
			setSelectedOptions([...(props.decision.selected_options ?? [])])
			setComment(answer)
			setError(null)
			setEditorTab('write')
		},
	)

	// Safely mount and render Mermaid preview blocks without raw innerHTML
	createEffect(
		() =>
			[
				previewEl(),
				editorTab() === 'preview' && isMermaidActive(),
				mermaidBlocks(),
				isDarkTheme(),
			] as const,
		([el, active, blocks, dark]) => {
			if (!el || !active) return
			el.textContent = ''
			for (const code of blocks) {
				const pre = document.createElement('pre')
				const codeEl = document.createElement('code')
				codeEl.className = 'language-mermaid'
				codeEl.textContent = code
				pre.appendChild(codeEl)
				el.appendChild(pre)
			}
			if (blocks.length > 0) {
				void renderMermaidDiagrams(el, dark)
			}
		},
	)

	function toggleOption(optionId: string) {
		setError(null)
		if (isMultiSelect()) {
			setSelectedOptions((prev) =>
				prev.includes(optionId)
					? prev.filter((id) => id !== optionId)
					: [...prev, optionId],
			)
		} else {
			setSelectedOptions([optionId])
		}
	}

	function insertMermaidTemplate() {
		const block = `\`\`\`mermaid\n${t('decision_mermaid_placeholder')}\n\`\`\``
		setComment((prev) => {
			const trimmed = prev.trimEnd()
			return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`
		})
		setEditorTab('write')
		setError(null)
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault()
		const chosen = allowsSelection() ? selectedOptions() : []
		const trimmedComment = comment().trim()

		if (chosen.length === 0 && trimmedComment === '') {
			setError(t('decision_answer_required'))
			return
		}

		setIsSubmitting(true)
		setError(null)
		try {
			await answerDecision(props.decision.id, {
				selected_options: chosen,
				answer: trimmedComment,
			})
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err))
		} finally {
			setIsSubmitting(false)
		}
	}

	async function handleDismiss() {
		setIsDismissing(true)
		setError(null)
		try {
			await updateDecisionStatus(props.decision.id, { status: 'dismissed' })
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err))
		} finally {
			setIsDismissing(false)
		}
	}

	const recordedSelectedSet = createMemo(
		() => new Set(props.decision.selected_options ?? []),
	)

	const hasRecordedAnswer = createMemo(
		() =>
			Boolean(props.decision.answer_html)
			|| Boolean(props.decision.answer && props.decision.answer.trim() !== ''),
	)

	return (
		<div class='jk-decision-composer-wrap'>
			<Show
				when={canCompose()}
				fallback={
					<div class='jk-decision-readonly'>
						{/* Read-only Options Display */}
						<Show when={hasOptions()}>
							<section class='jk-decision-section'>
								<div class='jk-decision-section-bar'>
									<h2 class='jk-section-label'>{t('decision_options')}</h2>
								</div>
								<div
									class='jk-decision-options-list'
									data-testid='decision-options-readonly'
								>
									<For each={props.decision.options ?? []} keyed={(o) => o.id}>
										{(opt) => {
											const isChosen = createMemo(() =>
												recordedSelectedSet().has(opt().id),
											)
											return (
												<div
													class='jk-decision-option-card'
													data-selected={isChosen() ? 'true' : undefined}
													data-readonly='true'
													data-testid={`decision-option-${opt().id}`}
												>
													<div class='jk-decision-option-head'>
														<Show when={isChosen()}>
															<span
																class='jk-decision-option-check'
																aria-hidden='true'
															>
																<Check class='jk-icon-xs' />
															</span>
														</Show>
														<strong class='jk-decision-option-label'>
															{opt().label}
														</strong>
														<div class='jk-decision-option-badges'>
															<Show when={opt().recommended === true}>
																<span
																	class='jk-badge'
																	data-variant='primary'
																	data-size='xs'
																	data-testid={`decision-option-recommended-${opt().id}`}
																>
																	{t('decision_option_recommended')}
																</span>
															</Show>
															<Show when={opt().current === true}>
																<span
																	class='jk-badge'
																	data-variant='success'
																	data-size='xs'
																	data-testid={`decision-option-current-${opt().id}`}
																>
																	{t('decision_option_current')}
																</span>
															</Show>
														</div>
													</div>

													<Show
														when={opt().description_html || opt().description}
													>
														<div class='jk-decision-option-desc'>
															<MarkdownContent
																html={opt().description_html}
																fallbackText={opt().description}
																isDark={isDarkTheme()}
															/>
														</div>
													</Show>

													<Show
														when={opt().media && (opt().media?.length ?? 0) > 0}
													>
														<div class='jk-decision-option-media'>
															<MediaGallery
																items={opt().media}
																testId={`decision-option-media-${opt().id}`}
															/>
														</div>
													</Show>
												</div>
											)
										}}
									</For>
								</div>
							</section>
						</Show>

						{/* Recorded Answer Display */}
						<Show when={hasRecordedAnswer()}>
							<section
								class='jk-decision-section'
								data-testid='decision-recorded-answer'
							>
								<div class='jk-decision-section-bar'>
									<h2 class='jk-section-label'>{t('decision_answer')}</h2>
								</div>
								<div class='jk-decision-prose-pad'>
									<MarkdownContent
										html={props.decision.answer_html}
										fallbackText={props.decision.answer}
										isDark={isDarkTheme()}
									/>
								</div>
							</section>
						</Show>

						{/* Static Read-Only Hint */}
						<Show when={isStaticMode()}>
							<div
								class='jk-decision-static-hint'
								data-testid='decision-static-readonly-hint'
							>
								{t('decision_static_readonly_hint')}
							</div>
						</Show>
					</div>
				}
			>
				<form
					class='jk-decision-composer'
					onSubmit={handleSubmit}
					data-testid='decision-composer'
				>
					{/* Selectable Option Cards */}
					<Show when={hasOptions()}>
						<fieldset
							class='jk-decision-options-fieldset'
							data-testid='decision-options-group'
						>
							<legend class='jk-decision-section-bar jk-section-label'>
								{allowsSelection()
									? isMultiSelect()
										? t('decision_selection_multi')
										: t('decision_selection_single')
									: t('decision_options')}
							</legend>
							<div class='jk-decision-options-list'>
								<For each={props.decision.options ?? []} keyed={(o) => o.id}>
									{(opt) => {
										const isSelected = createMemo(() =>
											selectedOptions().includes(opt().id),
										)
										const inputId = () =>
											`decision-${props.decision.id}-opt-${opt().id}`

										return (
											<div
												class='jk-decision-option-card'
												data-selected={isSelected() ? 'true' : undefined}
												data-testid={`decision-option-${opt().id}`}
											>
												<label
													class='jk-decision-option-label-wrap'
													for={inputId()}
												>
													<Show when={allowsSelection()}>
														<input
															id={inputId()}
															type={isMultiSelect() ? 'checkbox' : 'radio'}
															name={`decision-option-${props.decision.id}`}
															value={opt().id}
															checked={isSelected()}
															onChange={() => toggleOption(opt().id)}
															class='jk-decision-option-input'
															data-testid={`decision-option-input-${opt().id}`}
														/>
													</Show>
													<div class='jk-decision-option-content'>
														<div class='jk-decision-option-head'>
															<strong class='jk-decision-option-label'>
																{opt().label}
															</strong>
															<div class='jk-decision-option-badges'>
																<Show when={opt().recommended === true}>
																	<span
																		class='jk-badge'
																		data-variant='primary'
																		data-size='xs'
																		data-testid={`decision-option-recommended-${opt().id}`}
																	>
																		{t('decision_option_recommended')}
																	</span>
																</Show>
																<Show when={opt().current === true}>
																	<span
																		class='jk-badge'
																		data-variant='success'
																		data-size='xs'
																		data-testid={`decision-option-current-${opt().id}`}
																	>
																		{t('decision_option_current')}
																	</span>
																</Show>
															</div>
														</div>

														<Show
															when={opt().description_html || opt().description}
														>
															<div class='jk-decision-option-desc'>
																<MarkdownContent
																	html={opt().description_html}
																	fallbackText={opt().description}
																	isDark={isDarkTheme()}
																/>
															</div>
														</Show>
													</div>
												</label>

												<Show
													when={opt().media && (opt().media?.length ?? 0) > 0}
												>
													<div class='jk-decision-option-media'>
														<MediaGallery
															items={opt().media}
															testId={`decision-option-media-${opt().id}`}
														/>
													</div>
												</Show>
											</div>
										)
									}}
								</For>
							</div>
						</fieldset>
					</Show>

					{/* Markdown Comment Editor + Active-Only Mermaid Authoring */}
					<div class='jk-decision-comment-section'>
						<div class='jk-decision-section-bar jk-decision-editor-bar'>
							<label for='decision-comment-input' class='jk-section-label'>
								{t('decision_comment_label')}
							</label>

							<Show when={isMermaidActive()}>
								<div class='jk-decision-editor-controls'>
									<button
										type='button'
										class='jk-modal-bar-btn jk-glass-cell'
										onClick={() => setEditorTab('write')}
										aria-pressed={editorTab() === 'write' ? 'true' : 'false'}
										data-testid='decision-mermaid-write-tab'
									>
										{t('decision_mermaid_tab_write')}
									</button>
									<button
										type='button'
										class='jk-modal-bar-btn jk-glass-cell'
										onClick={() => setEditorTab('preview')}
										aria-pressed={editorTab() === 'preview' ? 'true' : 'false'}
										data-testid='decision-mermaid-preview-tab'
									>
										{t('decision_mermaid_tab_preview')}
									</button>
									<button
										type='button'
										class='jk-modal-bar-btn jk-glass-cell'
										onClick={insertMermaidTemplate}
										data-testid='decision-mermaid-insert'
									>
										<Sparkles class='jk-icon-xs' aria-hidden='true' />
										<span>{t('decision_mermaid_insert')}</span>
									</button>
								</div>
							</Show>
						</div>

						<div class='jk-decision-editor-body'>
							<Show
								when={isMermaidActive() && editorTab() === 'preview'}
								fallback={
									<textarea
										id='decision-comment-input'
										name='answer'
										rows={5}
										class='jk-textarea jk-mono'
										value={comment()}
										onInput={(e) => {
											setComment(e.currentTarget.value)
											setError(null)
										}}
										placeholder={t('decision_comment_placeholder')}
										aria-label={t('arial_decision_comment')}
										data-testid='decision-comment-input'
									/>
								}
							>
								<div
									class='jk-decision-mermaid-preview'
									data-testid='decision-mermaid-preview-panel'
								>
									<Show
										when={mermaidBlocks().length > 0}
										fallback={
											<p class='jk-subtle jk-decision-preview-empty'>
												{t('decision_comment_placeholder')}
											</p>
										}
									>
										<div ref={setPreviewEl} class='prose prose-sm' />
									</Show>
								</div>
							</Show>
						</div>
					</div>

					{/* Validation / Server Error */}
					<Show when={error()}>
						{(msg) => (
							<div
								class='jk-alert jk-decision-error'
								data-variant='danger'
								role='alert'
								data-testid='decision-composer-error'
							>
								<span>{msg()}</span>
							</div>
						)}
					</Show>

					{/* Action Footer */}
					<div class='jk-decision-composer-actions'>
						<button
							type='button'
							class='jk-btn'
							data-variant='ghost'
							disabled={isSubmitting() || isDismissing()}
							onClick={handleDismiss}
							data-testid='decision-dismiss'
						>
							{isDismissing()
								? t('decision_dismissing')
								: t('decision_dismiss')}
						</button>

						<button
							type='submit'
							class='jk-btn'
							data-variant='primary'
							disabled={isSubmitting() || isDismissing()}
							data-testid='decision-submit-answer'
						>
							{isSubmitting()
								? t('decision_submitting_answer')
								: t('decision_submit_answer')}
						</button>
					</div>
				</form>
			</Show>
		</div>
	)
}
