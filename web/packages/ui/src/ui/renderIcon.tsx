import type { LucideIcon, LucideProps } from '@lucide/solid'
import { render } from '@solidjs/web'
import { runWithOwner } from 'solid-js'

/**
 * Imperatively mounts a Lucide Solid icon into a DOM container and returns
 * its Solid root disposer so callers can tear down mounted icons cleanly.
 */
export function mountIcon(
	container: HTMLElement,
	Icon: LucideIcon,
	props: LucideProps = {},
): () => void {
	return runWithOwner(null, () => render(() => <Icon {...props} />, container))
}
