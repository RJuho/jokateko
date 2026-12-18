import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'

const publicDir = resolve(import.meta.dirname, '../public')

const TARGETS = [
	{ svg: 'icon.svg', png: 'icon-192.png', size: 192 },
	{ svg: 'icon.svg', png: 'icon-512.png', size: 512 },
	{ svg: 'icon-maskable.svg', png: 'icon-maskable-512.png', size: 512 },
	{ svg: 'icon.svg', png: 'apple-touch-icon.png', size: 180 },
]

async function main() {
	const browser = await chromium.launch()
	try {
		for (const target of TARGETS) {
			const svgContent = await readFile(resolve(publicDir, target.svg), 'utf8')
			const page = await browser.newPage({
				viewport: { width: target.size, height: target.size },
				deviceScaleFactor: 1,
			})
			await page.setContent(
				`<!doctype html><html><body style="margin:0;padding:0;width:${target.size}px;height:${target.size}px;overflow:hidden;background:transparent">${svgContent.replace('<svg ', `<svg width="${target.size}" height="${target.size}" `)}</body></html>`,
			)
			await page.screenshot({
				path: resolve(publicDir, target.png),
				omitBackground: false,
			})
			await page.close()
			console.log(
				`Generated public/${target.png} (${target.size}x${target.size})`,
			)
		}
	} finally {
		await browser.close()
	}
}

main().catch((err) => {
	console.error('Failed to render PWA icons:', err)
	process.exit(1)
})
