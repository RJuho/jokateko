import '@jokateko/ui/styles.css'
import './pwa.css'
import { initDocumentLang, initTheme } from '@jokateko/ui'
import { render } from '@solidjs/web'
import { PwaApp } from './PwaApp'

initTheme()
initDocumentLang()

const root = document.getElementById('app')
if (root) {
	render(() => <PwaApp />, root)
}
