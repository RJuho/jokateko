import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BINARY_PATH } from './paths'

export interface TestServerInstance {
	dir: string
	url: string
	port: number
	stop: () => Promise<void>
}

export interface CustomTask {
	id: string
	title: string
	status: string
	priority: string
	milestone?: string
	tags: string[]
	summary: string
	body?: string
	created_at?: string
	changed_at?: string
	target_at?: string
}

export interface CustomStrategy {
	id: string
	title: string
	tier: number
	summary: string
	tags?: string[]
	body?: string
}

export interface CustomGlossaryTerm {
	id: string
	title: string
	summary: string
	tags?: string[]
	body?: string
}

export interface CustomMilestone {
	id: string
	title: string
	status?: 'open' | 'closed'
	target_start_at?: string
	target_end_at?: string
	target_date?: string
	summary?: string
	tags?: string[]
	body?: string
}

export async function startTestServer(options?: {
	customConfig?: string
	customTasks?: CustomTask[]
	customStrategies?: CustomStrategy[]
	customGlossary?: CustomGlossaryTerm[]
	customMilestones?: CustomMilestone[]
	// Writes extra workspace files after init, before the daemon starts
	seed?: (dir: string) => void
}): Promise<TestServerInstance> {
	const dir = mkdtempSync(join(tmpdir(), 'jokateko-e2e-'))
	const binaryPath = BINARY_PATH

	// 1. Initialize workspace via jokateko init
	await new Promise<void>((resolve, reject) => {
		const initProc = spawn(binaryPath, ['init', '-dir', dir])
		initProc.on('exit', (code) => {
			if (code === 0) resolve()
			else reject(new Error(`jokateko init failed with code ${code}`))
		})
	})

	// 1b. Write custom config if provided
	if (options?.customConfig) {
		const configPath = join(dir, '.jokateko', 'config.toml')
		writeFileSync(configPath, options.customConfig, 'utf8')
	}

	// 2. Write any custom tasks
	if (options?.customTasks) {
		for (const task of options.customTasks) {
			const taskPath = join(dir, '.jokateko', 'tasks', `${task.id}.md`)
			let content = `+++
id = "${task.id}"
title = "${task.title}"
status = "${task.status}"
priority = "${task.priority}"
tags = [${(task.tags ?? []).map((t) => `"${t}"`).join(', ')}]
summary = "${task.summary || task.title || 'Task summary'}"
`
			if (task.milestone) {
				content += `milestone = "${task.milestone}"\n`
			}
			if (task.created_at) {
				content += `created_at = "${task.created_at}"\n`
			}
			if (task.changed_at) {
				content += `changed_at = "${task.changed_at}"\n`
			}
			if (task.target_at) {
				content += `target_at = "${task.target_at}"\n`
			}
			content += `+++
${task.body || '## Acceptance Criteria\n- [ ] Task requirement\n'}
`
			writeFileSync(taskPath, content, 'utf8')
		}
	}

	// 2b. Write any custom strategies
	if (options?.customStrategies) {
		for (const s of options.customStrategies) {
			const stratPath = join(dir, '.jokateko', 'strategies', `${s.id}.md`)
			const content = `+++
title = "${s.title}"
tier = ${s.tier}
summary = "${s.summary || s.title || 'Strategy summary'}"
tags = [${(s.tags || []).map((t) => `"${t}"`).join(', ')}]
+++

${s.body || ''}
`
			writeFileSync(stratPath, content, 'utf8')
		}
	}

	// 2c. Write any custom glossary terms
	if (options?.customGlossary) {
		for (const g of options.customGlossary) {
			const glossPath = join(dir, '.jokateko', 'glossary', `${g.id}.md`)
			const content = `+++
title = "${g.title}"
summary = "${g.summary || g.title || 'Glossary summary'}"
tags = [${(g.tags || []).map((t) => `"${t}"`).join(', ')}]
+++

${g.body || ''}
`
			writeFileSync(glossPath, content, 'utf8')
		}
	}

	// 2d. Write any custom milestones
	if (options?.customMilestones) {
		for (const m of options.customMilestones) {
			const mPath = join(dir, '.jokateko', 'milestones', `${m.id}.md`)
			let content = `+++
title = "${m.title}"
status = "${m.status || 'open'}"
`
			if (m.target_start_at) content += `target_start_at = "${m.target_start_at}"\n`
			if (m.target_end_at) content += `target_end_at = "${m.target_end_at}"\n`
			if (m.target_date) content += `target_date = "${m.target_date}"\n`
			content += `summary = "${m.summary || m.title || 'Milestone summary'}"\n`
			content += `+++\n\n${m.body || ''}\n`
			writeFileSync(mPath, content, 'utf8')
		}
	}

	options?.seed?.(dir)

	// 3. Launch daemon with port 0
	let srvProc: any
	let serverUrl = ''
	let serverPort = 0

	await new Promise<void>((resolve, reject) => {
		srvProc = spawn(binaryPath, ['serve', '-dir', dir, '-port', '0'], {
			env: {
				...process.env,
				JOKATEKO_P2P_STATE_DIR: join(dir, '.p2p-state'),
				JOKATEKO_P2P_SIGNALING_URL: '',
			},
		})
		let output = ''

		srvProc.stdout?.on('data', (data: any) => {
			output += data.toString()
			const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/)
			if (match) {
				serverPort = Number.parseInt(match[1], 10)
				serverUrl = `http://127.0.0.1:${serverPort}`
				resolve()
			}
		})

		srvProc.stderr?.on('data', (data: any) => {
			output += data.toString()
		})

		srvProc.on('error', reject)
		srvProc.on('exit', (code: number) => {
			if (code !== 0 && !serverUrl) {
				reject(new Error(`Server exited prematurely with code ${code}: ${output}`))
			}
		})

		setTimeout(() => {
			if (!serverUrl) reject(new Error(`Timed out waiting for server to start: ${output}`))
		}, 10000)
	})

	// 4. Poll health endpoint until healthy
	let healthy = false
	for (let i = 0; i < 30; i++) {
		try {
			const res = await fetch(`${serverUrl}/api/health`)
			if (res.ok) {
				healthy = true
				break
			}
		} catch {
			// wait
		}
		await new Promise((r) => setTimeout(r, 100))
	}

	if (!healthy) {
		srvProc.kill('SIGKILL')
		rmSync(dir, { recursive: true, force: true })
		throw new Error(`Server at ${serverUrl} did not respond healthy`)
	}

	return {
		dir,
		url: serverUrl,
		port: serverPort,
		stop: async () => {
			if (srvProc && !srvProc.killed) {
				srvProc.kill('SIGTERM')
			}
			try {
				rmSync(dir, { recursive: true, force: true })
			} catch {
				// ignore cleanup error
			}
		},
	}
}
