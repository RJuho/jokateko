import { ExternalLink, FolderGit2, X } from 'lucide-preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import staticLicensesData from '../../data/licenses.json'
import {
	aboutModalInitialTab,
	config,
	displayVersion as formatVersion,
	isAboutModalOpen,
	mode,
} from '../../state/store'
import { copyToClipboard } from '../../utils/clipboard'
import { t, tf } from '../../utils/i18n'
import { logoSrc } from '../../utils/logo'
import { Modal } from '../common/Modal'

export function normalizeExternalURL(raw?: string): string {
	if (!raw) return ''
	let url = raw.trim()
	url = url
		.replace(/^git\+/, '')
		.replace(/^git:\/\//, 'https://')
		.replace(/\.git$/, '')

	let normalized = ''
	if (url.startsWith('ssh://git@github.com/')) {
		normalized = `https://github.com/${url.slice('ssh://git@github.com/'.length)}`
	} else if (url.startsWith('git@github.com:')) {
		normalized = `https://github.com/${url.slice('git@github.com:'.length)}`
	} else if (url.startsWith('github:')) {
		normalized = `https://github.com/${url.slice(7)}`
	} else if (url.startsWith('http://')) {
		normalized = `https://${url.slice(7)}`
	} else if (url.startsWith('https://')) {
		normalized = url
	} else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
		return ''
	} else if (url.startsWith('github.com/')) {
		normalized = `https://${url}`
	} else {
		const parts = url.split('/')
		if (
			parts.length === 2
			&& !parts[0].includes('.')
			&& !parts[0].includes(':')
		) {
			normalized = `https://github.com/${url}`
		} else if (url.includes('.')) {
			normalized = `https://${url}`
		}
	}

	if (!/^https?:\/\//i.test(normalized)) {
		return ''
	}
	try {
		const parsed = new URL(normalized)
		return parsed.protocol === 'https:' || parsed.protocol === 'http:'
			? parsed.href
			: ''
	} catch {
		return ''
	}
}

interface PackageLicense {
	name: string
	version: string
	license: string
	ecosystem: 'go' | 'npm'
	url?: string
	text?: string
}

interface ProjectLicense {
	name: string
	version: string
	license: string
	url: string
	text: string
}

interface LicenseReport {
	project: ProjectLicense
	packages: PackageLicense[]
}

export function AboutModal() {
	const isOpen = isAboutModalOpen.value
	const [mounted, setMounted] = useState(isOpen)
	const isLive = mode.value === 'live'
	const build = config.value.build
	const displayVersion = formatVersion(build)

	const [activeTab, setActiveTab] = useState<'about' | 'licenses'>(
		aboutModalInitialTab.value || 'about',
	)

	useEffect(() => {
		if (isOpen) {
			setMounted(true)
			setActiveTab(aboutModalInitialTab.value || 'about')
		}
	}, [isOpen])

	const [searchQuery, setSearchQuery] = useState('')
	const [ecosystemFilter, setEcosystemFilter] = useState<'all' | 'go' | 'npm'>(
		'all',
	)
	const [expandedPkg, setExpandedPkg] = useState<string | null>(null)
	const [copiedText, setCopiedText] = useState(false)
	const [report, setReport] = useState<LicenseReport>(
		staticLicensesData as LicenseReport,
	)

	// In live mode, fetch latest about and licenses data from the daemon
	useEffect(() => {
		if (!isLive || !isOpen) return

		let cancelled = false
		fetch('/api/licenses')
			.then((res) => (res.ok ? res.json() : null))
			.then((data: LicenseReport | null) => {
				if (!cancelled && data && data.packages) {
					setReport(data)
				}
			})
			.catch(() => {
				// Fallback to static bundled data
			})

		return () => {
			cancelled = true
		}
	}, [isLive, isOpen])

	function closeModal() {
		isAboutModalOpen.value = false
		setExpandedPkg(null)
	}

	const filteredPackages = useMemo(() => {
		const q = searchQuery.trim().toLowerCase()
		return report.packages.filter((pkg) => {
			if (ecosystemFilter !== 'all' && pkg.ecosystem !== ecosystemFilter) {
				return false
			}
			if (!q) return true
			const inName = pkg.name.toLowerCase().includes(q)
			const inLicense = pkg.license.toLowerCase().includes(q)
			const inUrl = (pkg.url || '').toLowerCase().includes(q)
			return inName || inLicense || inUrl
		})
	}, [report.packages, searchQuery, ecosystemFilter])

	const goCount = report.packages.filter((p) => p.ecosystem === 'go').length
	const npmCount = report.packages.filter((p) => p.ecosystem === 'npm').length

	async function copyLicenseText(text: string) {
		if (await copyToClipboard(text)) {
			setCopiedText(true)
			setTimeout(() => setCopiedText(false), 2000)
		}
	}

	if (!isOpen && !mounted) return null

	return (
		<Modal
			open={isOpen}
			onClose={closeModal}
			onExited={() => {
				if (!isAboutModalOpen.value) {
					setMounted(false)
				}
			}}
			size='lg'
			mobileSheet
			testId='about-modal'
			ariaLabel={t('arial_about_dialog')}
		>
			<div class='jk-modal-topbar'>
				<div class='jk-task-detail-meta-strip no-scrollbar'>
					<span class='jk-modal-cell jk-about-brand-cell'>
						<img
							src={logoSrc}
							alt=''
							aria-hidden='true'
							class='jk-about-logo'
							data-testid='about-modal-logo'
						/>
						<h2 class='jk-about-brand-title'>Jokateko</h2>
					</span>
					<span class='jk-modal-cell jk-mono'>{displayVersion}</span>
					<span class='jk-modal-cell jk-mono jk-subtle'>MIT</span>
				</div>

				<button
					type='button'
					onClick={closeModal}
					class='jk-modal-win-btn jk-glass-cell'
					aria-label={t('arial_close_modal')}
					data-testid='about-modal-close'
				>
					<X class='jk-icon-md' aria-hidden='true' />
				</button>
			</div>

			<div class='jk-about-tabs-bar' role='tablist'>
				<button
					type='button'
					role='tab'
					aria-selected={activeTab === 'about'}
					data-glass-active={activeTab === 'about' ? 'true' : undefined}
					onClick={() => setActiveTab('about')}
					data-testid='about-tab-btn'
					class='jk-about-tab jk-glass-cell'
				>
					{t('about_tab_project')}
				</button>
				<button
					type='button'
					role='tab'
					aria-selected={activeTab === 'licenses'}
					data-glass-active={activeTab === 'licenses' ? 'true' : undefined}
					onClick={() => setActiveTab('licenses')}
					data-testid='licenses-tab-btn'
					class='jk-about-tab jk-glass-cell'
				>
					<span>{t('about_tab_licenses')}</span>
					<span class='jk-mono jk-about-tab-count'>
						{report.packages.length}
					</span>
				</button>
			</div>

			<div class='jk-dialog-body jk-modal-grid-body'>
				{activeTab === 'about' ? (
					<>
						<div class='jk-about-overview'>
							<h3 class='jk-about-section-heading'>
								{t('about_overview_title')}
							</h3>
							<p class='jk-muted'>{t('about_overview_text')}</p>
							<p class='jk-field-hint'>{t('about_tagline')}</p>
						</div>

						<div class='jk-about-meta-strip'>
							<a
								href={
									normalizeExternalURL(report.project.url)
									|| 'https://github.com/RJuho/jokateko'
								}
								target='_blank'
								rel='noopener noreferrer'
								class='jk-modal-cell jk-modal-cell-btn jk-glass-cell'
							>
								<FolderGit2 class='jk-icon-sm' aria-hidden='true' />
								<span>{t('about_github_repo')}</span>
							</a>
							<span class='jk-modal-cell jk-mono jk-subtle'>
								Go: {build?.go_version || '1.27'}
							</span>
							<span class='jk-modal-cell jk-mono jk-subtle'>
								{tf('about_platform', {
									platform: build?.platform || 'linux/amd64',
								})}
							</span>
						</div>

						<div class='jk-task-detail-bar'>
							<h3 class='jk-section-label jk-task-detail-bar-label'>
								{t('about_cli_title')}
							</h3>
						</div>
						<div class='jk-about-cli-band'>
							<p class='jk-field-hint'>{t('about_cli_text')}</p>
							<pre class='jk-code-block'>
								{
									'$ jokateko about\n$ jokateko licenses\n$ jokateko licenses --full'
								}
							</pre>
						</div>

						<div class='jk-task-detail-bar'>
							<h3 class='jk-section-label jk-task-detail-bar-label'>
								{t('about_project_license')}
							</h3>
							<div class='jk-about-bar-actions'>
								<span class='jk-about-osi-cell'>{t('about_osi_approved')}</span>
								<button
									type='button'
									onClick={() => copyLicenseText(report.project.text)}
									class='jk-modal-bar-btn jk-glass-cell'
								>
									{copiedText ? t('copied') : t('about_copy_license')}
								</button>
							</div>
						</div>
						<pre class='jk-code-block jk-about-license-pre'>
							{report.project.text}
						</pre>
					</>
				) : (
					<>
						<div class='jk-about-filter-bar'>
							<div class='jk-input-cell jk-about-search-wrap'>
								<input
									id='license-search'
									name='license-search'
									type='search'
									placeholder={t('about_license_search_placeholder')}
									value={searchQuery}
									onInput={(e) =>
										setSearchQuery((e.target as HTMLInputElement).value)
									}
									data-testid='license-search-input'
								/>
							</div>

							<div class='jk-about-eco-group'>
								<button
									type='button'
									onClick={() => setEcosystemFilter('all')}
									data-testid='filter-all-btn'
									class='jk-about-eco-btn jk-glass-cell'
									aria-pressed={ecosystemFilter === 'all'}
								>
									{tf('about_filter_all', { count: report.packages.length })}
								</button>
								<button
									type='button'
									onClick={() => setEcosystemFilter('go')}
									data-testid='filter-go-btn'
									class='jk-about-eco-btn jk-glass-cell'
									aria-pressed={ecosystemFilter === 'go'}
								>
									{tf('about_filter_go', { count: goCount })}
								</button>
								<button
									type='button'
									onClick={() => setEcosystemFilter('npm')}
									data-testid='filter-npm-btn'
									class='jk-about-eco-btn jk-glass-cell'
									aria-pressed={ecosystemFilter === 'npm'}
								>
									{tf('about_filter_web', { count: npmCount })}
								</button>
							</div>
						</div>

						{filteredPackages.length > 0 ? (
							<div class='jk-license-list'>
								{filteredPackages.map((pkg) => {
									const isExpanded = expandedPkg === pkg.name
									const pkgHref = normalizeExternalURL(pkg.url)
									return (
										<div
											key={`${pkg.ecosystem}-${pkg.name}`}
											data-testid='license-package-item'
											class='jk-license-item'
										>
											<div class='jk-license-row'>
												<div class='jk-license-info'>
													<strong class='jk-license-name jk-truncate'>
														{pkg.name}
													</strong>
													<span class='jk-mono jk-license-meta'>
														{pkg.version}
													</span>
													<span class='jk-mono jk-uppercase jk-license-eco'>
														{pkg.ecosystem}
													</span>
													<span class='jk-mono jk-license-meta'>
														{pkg.license}
													</span>
												</div>

												<div class='jk-license-actions'>
													{pkgHref && (
														<a
															href={pkgHref}
															target='_blank'
															rel='noopener noreferrer'
															class='jk-license-repo-link jk-glass-cell'
															title={t('arial_open_repository')}
															aria-label={tf('arial_open_repository_for', {
																name: pkg.name,
															})}
														>
															<span class='jk-sr-only'>
																{tf('arial_open_repository_for', {
																	name: pkg.name,
																})}
															</span>
															<ExternalLink
																class='jk-icon-sm'
																aria-hidden='true'
															/>
														</a>
													)}
													{pkg.text && (
														<button
															type='button'
															onClick={() =>
																setExpandedPkg(isExpanded ? null : pkg.name)
															}
															data-testid='license-view-text-btn'
															class='jk-modal-bar-btn jk-glass-cell'
														>
															{isExpanded
																? t('about_hide_license')
																: t('about_view_license')}
														</button>
													)}
												</div>
											</div>

											{isExpanded && pkg.text && (
												<div class='jk-license-expand'>
													<div class='jk-task-detail-bar'>
														<span class='jk-section-label jk-task-detail-bar-label'>
															{t('about_full_license_text')}
														</span>
														<button
															type='button'
															onClick={() => copyLicenseText(pkg.text || '')}
															class='jk-modal-bar-btn jk-glass-cell'
														>
															{copiedText ? t('copied') : t('copy')}
														</button>
													</div>
													<pre class='jk-code-block jk-pre-scroll jk-about-license-pre'>
														{pkg.text}
													</pre>
												</div>
											)}
										</div>
									)
								})}
							</div>
						) : (
							<div class='jk-about-empty'>
								{tf('about_no_dependencies_match', { query: searchQuery })}
							</div>
						)}
					</>
				)}
			</div>
		</Modal>
	)
}
