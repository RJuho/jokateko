import {
	App,
	createHttpTransport,
	initDocumentLang,
	initTheme,
	setTransport,
} from '@jokateko/ui'
import { render } from '@solidjs/web'

// Initialize theme, document language, and default live HTTP transport before mounting
initTheme()
initDocumentLang()
setTransport(createHttpTransport())

const root = document.getElementById('app')
if (root) {
	render(() => <App />, root)
}
