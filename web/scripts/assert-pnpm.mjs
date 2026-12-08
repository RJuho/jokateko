const execpath = process.env.npm_execpath ?? ''
const requirePnpm = process.argv.includes('--require-pnpm')
const isPnpm = /pnpm/i.test(execpath)

if ((requirePnpm && !isPnpm) || (execpath !== '' && !isPnpm)) {
	console.error('Use pnpm instead of npm.')
	process.exit(1)
}
