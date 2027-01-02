/**
 * Browser half: the page "Agent Threads" with its row in the left sidebar, the tab in the right sidebar,
 * the consent popup on every page, the row's configuration page, the cards of external messages and of messages from
 * other Sessions in the chat, and the "+" entry of the composer with the dialog that makes a key for another tool.
 *
 * Every contribution is a Cordis effect, so a hot unload removes them together. All data comes from the
 * plugin's own routes: a Session-scoped remote call would load the target. The popup must work without the
 * other surfaces, so the services that only they need are injected apart.
 *
 * @module dsh-session-peers/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the declarations of the services on `ctx`, and the slots this half registers into.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-commands/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ConfigurePage } from './ConfigurePage.tsx'
import { createExternalCard } from './ExternalCard.tsx'
import { ExternalJump } from './external-jump.ts'
import { externalMessageDefinition } from './external-message.ts'
import { KeyIcon, ThreadsIcon } from './icons.tsx'
import { createKeyDialog } from './KeyDialog.tsx'
import type { KeyListDeps } from './KeyList.tsx'
import { KeysStore } from './keys-store.ts'
import { en, LOCALE_NAMESPACE, zh } from './locales.ts'
import type { PeersLocaleKey } from './locales.ts'
import { createPeerCard } from './PeerCard.tsx'
import { peerMessageDefinition } from './peer-message.ts'
import { RequestsStore } from './requests-store.ts'
import { createRequestModal } from './RequestModal.tsx'
import { SessionLinks } from './session-links.ts'
import { createSidebarCounter } from './SidebarRow.tsx'
import { installStyles } from './styles.ts'
import { PAGE, ThreadsStore } from './threads-store.ts'
import { createThreadsPage } from './ThreadsPage.tsx'
import { createThreadsTab } from './ThreadsTab.tsx'

export type { ConfigurePageProps } from './ConfigurePage.tsx'
export type { PeersLocaleKey } from './locales.ts'
export type { RequestModalProps } from './RequestModal.tsx'
export type { SidebarCounterProps } from './SidebarRow.tsx'
export type { ThreadsPageDeps, ThreadsPageProps } from './ThreadsPage.tsx'
export type { ThreadsTabDeps, ThreadsTabProps } from './ThreadsTab.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Copy of the page, the tab, the popup and the configuration page. */
    dshSessionPeers: PeersLocaleKey
  }
}

/** Services the popup and the configuration page read. */
export const inject = ['slots', 'locale', 'configForms']

/** Package name and row id; the row id is also the settings namespace. */
const PLUGIN_ID = 'dsh-session-peers'
/** Key of the page in `main`, and id of its row. */
const PANEL_ID = PLUGIN_ID as MainPanelId
/** After Missions (0.75). */
const ROW_ORDER = 0.9
/** After Debate Arena (45). */
const GUIDE_ORDER = 50

/**
 * Register the dictionaries, the stylesheet and every surface.
 * @param ctx - browser-side plugin context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(LOCALE_NAMESPACE)
  ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), `${PLUGIN_ID}: dictionaries`)
  ctx.effect(() => installStyles(), `${PLUGIN_ID}: styles`)
  const requests = new RequestsStore()
  ctx.effect(() => requests.start(), `${PLUGIN_ID}: requests`)
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: `${PLUGIN_ID}.request`, locale: LOCALE_NAMESPACE,
  }, createRequestModal(requests))), `${PLUGIN_ID}: popup`)
  ctx.effect(
    () => ctx.configForms.whileServed([PLUGIN_ID], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
      name: 'plugins.row.config',
      key: `${PLUGIN_ID}#${PLUGIN_ID}`,
      locale: LOCALE_NAMESPACE,
    }, ConfigurePage))),
    `${PLUGIN_ID}: configuration page`,
  )

  const links = new SessionLinks()
  ctx.inject(['sessions', 'workspaces', 'uiWorkspace'], (inner) => {
    const { sessions, workspaces, uiWorkspace } = inner
    inner.effect(
      () => links.connect(sessions, workspaces, (id) => { uiWorkspace.openSession(id as SessionId) }),
      `${PLUGIN_ID}: links to Sessions`,
    )
  })

  const store = new ThreadsStore()
  let openPage = (): void => {}
  let uncover = (): void => {}
  ctx.inject(['sidebarRight'], ({ sidebarRight }) => {
    uncover = () => { if (sidebarRight.isFullscreen()) sidebarRight.toggleExpanded() }
    return () => { uncover = () => {} }
  })
  const jump = new ExternalJump(() => { uncover() })
  const openThread = (thread: string): void => {
    store.go(PAGE, { view: 'threads', thread, opened: true })
    openPage()
  }
  ctx.inject(['uiConversation'], (inner) => {
    inner.effect(() => inner.uiConversation.events.register(externalMessageDefinition), `${PLUGIN_ID}: external messages`)
    inner.effect(() => inner.slots.inject('conversation.chat.node', () => inner.slots.register({
      name: 'conversation.chat.node', key: 'external-message', locale: LOCALE_NAMESPACE,
    }, createExternalCard(jump))), `${PLUGIN_ID}: card of an external message`)
    inner.effect(() => inner.uiConversation.events.register(peerMessageDefinition), `${PLUGIN_ID}: messages from other Sessions`)
    inner.effect(() => inner.slots.inject('conversation.chat.node', () => inner.slots.register({
      name: 'conversation.chat.node', key: 'peer-message', locale: LOCALE_NAMESPACE,
    }, createPeerCard({ links, openThread }))), `${PLUGIN_ID}: card of a message from another Session`)
  })

  const keys = new KeysStore(requests)
  const keyList: KeyListDeps = {
    keys,
    showMessage: ({ session, message }) => {
      links.open(session.id)
      // First the history, so that the chat does not open and grow after the jump.
      if (message?.seq != null) void links.reveal(session.id, message.seq).then(() => { jump.to(message.id) })
    },
  }
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: `${PLUGIN_ID}.key`, locale: LOCALE_NAMESPACE,
  }, createKeyDialog(keys, links))), `${PLUGIN_ID}: key dialog`)
  ctx.inject(['commandUi'], (inner) => {
    inner.effect(() => inner.commandUi.register({
      name: 'one-time-key',
      label: () => t('keyCommand'),
      description: () => t('keyCommandHint'),
      icon: KeyIcon,
      available: ({ sessionId }) => links.takesKey(sessionId),
      ui: { kind: 'action', run: ({ sessionId }) => { keys.open(sessionId) } },
    }), `${PLUGIN_ID}: "+" entry of the composer`)
  })

  ctx.inject(['layout'], (inner) => {
    const { layout } = inner
    const page = createThreadsPage({ ...keyList, store, requests, links, settings: ctx.configForms.get(PLUGIN_ID) })
    inner.effect(() => inner.slots.inject('main', () => {
      const dispose = inner.slots.register({ name: 'main', key: PANEL_ID, locale: LOCALE_NAMESPACE }, page)
      openPage = () => { layout.selectPanel(PANEL_ID) }
      return () => {
        openPage = () => {}
        // Leave first: a selected panel whose key is gone would leave the main column empty.
        if (layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) layout.selectPanel(null)
        dispose()
      }
    }), `${PLUGIN_ID}: page`)
    inner.effect(() => inner.slots.inject('sidebar.panellist', () => inner.slots.register({
      name: 'sidebar.panellist', id: PANEL_ID, order: ROW_ORDER, label: () => t('pageTitle'), locale: LOCALE_NAMESPACE,
    }, ThreadsIcon)), `${PLUGIN_ID}: sidebar row`)
    inner.effect(() => inner.slots.inject('sidebar.panellist.trailing', () => inner.slots.register({
      name: 'sidebar.panellist.trailing', id: PANEL_ID, locale: LOCALE_NAMESPACE,
    }, createSidebarCounter(requests))), `${PLUGIN_ID}: sidebar counter`)
  })
  ctx.inject(['sidebarRightTabs'], (inner) => {
    inner.effect(() => inner.sidebarRightTabs.register({
      id: PLUGIN_ID,
      kind: PLUGIN_ID,
      title: () => t('pageTitle'),
      guide: [{
        id: 'threads', order: GUIDE_ORDER, icon: ThreadsIcon, title: () => t('pageTitle'), description: () => t('pageDescription'),
      }],
    }), `${PLUGIN_ID}: tab kind`)
    inner.effect(() => inner.slots.inject('sidebar.right.pane.tab', () => inner.slots.register({
      name: 'sidebar.right.pane.tab', key: PLUGIN_ID, locale: LOCALE_NAMESPACE,
    }, createThreadsTab({ ...keyList, store, requests, links, openPage: () => { openPage() } }))), `${PLUGIN_ID}: tab`)
  })
}
