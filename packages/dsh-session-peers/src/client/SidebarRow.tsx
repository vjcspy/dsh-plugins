/**
 * The row of the page in the left sidebar: its icon and its counter. The sidebar owns the button around them.
 *
 * @module dsh-session-peers/client/SidebarRow
 */

import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { LOCALE_NAMESPACE } from './locales.ts'
import { useRequests } from './requests-store.ts'
import type { RequestsStore } from './requests-store.ts'

/** Props the renderer binds for the counter. */
export type SidebarCounterProps = PropsRuntime<'sidebar.panellist.trailing'> & PropsLocale<typeof LOCALE_NAMESPACE>

/**
 * Bind the counter to the poll that runs on every page.
 * @param store - the store of the plugin.
 * @returns the component of the `sidebar.panellist.trailing` entry.
 */
export function createSidebarCounter(store: RequestsStore) {
  return function SidebarCounter({ t, wide }: SidebarCounterProps) {
    const { requests, unread } = useRequests(store)
    const due = requests.length
    // The collapsed rail has room for one number; a decision comes before news.
    const isUnreadShown = unread > 0 && (wide || due === 0)
    return (
      <span className="dsh-session-peers-counter" data-rail={!wide}>
        {due === 0 ? null : <span className="dsh-session-peers-count" data-tone="due" aria-hidden="true">{due}</span>}
        {isUnreadShown ? <span className="dsh-session-peers-count" data-tone="new" aria-hidden="true">{unread}</span> : null}
        <span className="dsh-session-peers-hidden">
          {[...due > 0 ? [t('sumWaiting', { count: due })] : [], ...unread > 0 ? [t('sumUnread', { count: unread })] : []].join(', ')}
        </span>
      </span>
    )
  }
}
