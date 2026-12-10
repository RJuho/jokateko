import { render } from '@solidjs/web'
import { App } from './App'
import { initTheme } from './state/theme'
import { initDocumentLang } from './utils/i18n'

// Initialize theme and document language before mounting
initTheme()
initDocumentLang()

const root = document.getElementById('app')
if (root) {
	render(() => <App />, root)
}
