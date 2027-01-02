/**
 * The tab in the right sidebar: what waits for the Human, the threads, the keys for outside tools and the direct
 * messages of the Session that is open. A thread opens in place.
 *
 * @module dsh-session-peers/client/ThreadsTab
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { Button, IconChevronLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { Conversation } from './Conversation.tsx'
import { LeaveIcon } from './icons.tsx'
import { KeySection } from './KeyList.tsx'
import type { KeyListDeps } from './KeyList.tsx'
import type { LOCALE_NAMESPACE, PeersLocaleKey } from './locales.ts'
import { FlowRow } from './MessageRow.tsx'
import { isConfirmation, isExternal, useRequests } from './requests-store.ts'
import type { Decision, RequestsStore } from './requests-store.ts'
import type { SessionLinks } from './session-links.ts'
import { matchingThreads, ThreadList } from './ThreadList.tsx'
import { newThread, PAGE, useKeptScroll, useThreads } from './threads-store.ts'
import type { Place, ThreadsStore } from './threads-store.ts'
import { UiProvider, useUi } from './ui.tsx'
import { DecisionCard } from './WaitingView.tsx'

/** What the tab needs from the plugin. */
export interface ThreadsTabDeps extends KeyListDeps {
  readonly store: ThreadsStore
  readonly requests: RequestsStore
  readonly links: SessionLinks
  readonly openPage: () => void
}

/** Props the renderer binds for the tab. */
export type ThreadsTabProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<typeof LOCALE_NAMESPACE>

const EMPTY_KEY = {
  open: 'noSessionOpenThreads', resolved: 'noSessionResolvedThreads', all: 'noSessionThreads',
} as const satisfies Record<Place['filter'], PeersLocaleKey>

const concerns = (decision: Decision, session: string): boolean =>
  decision.target.id === session || (!isConfirmation(decision) && !isExternal(decision) && decision.sender.id === session)

function Tab({ store, requests, links, keys, showMessage, openPage, session, isVisible }: ThreadsTabDeps & { readonly session: string; readonly isVisible: boolean }) {
  const { t } = useUi()
  const board = useThreads(store, state => state.board)
  const failure = useThreads(store, state => state.failure)
  const flow = useThreads(store, ({ agents }) => agents.get(session))
  const place = useThreads(store, () => store.place(session))
  const decisions = useRequests(requests).requests.filter(decision => concerns(decision, session))
  const takesKey = useSyncExternalStore(links.subscribe, () => links.takesKey(session))
  useEffect(() => store.showAgent(session), [store, session])
  const scroll = useKeptScroll<HTMLDivElement>(store, `${session} list`)
  const go = useCallback((change: Partial<Place>) => { store.go(session, change) }, [store, session])
  const openThread = useCallback((thread: string) => { go({ thread, opened: true }) }, [go])

  // Who was only addressed is not among the participants, so the messages of the agent tell the rest.
  const reached = new Set(flow?.data?.entries.flatMap(({ thread }) => thread === null ? [] : [thread.id]))
  const isKnown = flow?.data !== undefined || flow?.failure !== undefined
  const own = isKnown
    ? board?.threads.filter(({ id, participants }) =>
      reached.has(id) || participants.some(author => author.kind === 'agent' && author.id === session))
    : undefined
  // The keys above say the same about a message from outside.
  const direct = flow?.data?.entries.filter(({ thread, author }) => thread === null && author.kind !== 'external') ?? []
  const thread = place.opened ? place.thread : undefined

  const startThread = (): void => {
    const key = newThread(`@${session}`)
    // The own Session is offered, and not marked: in a new thread the Human chooses everybody himself.
    if (!store.getSnapshot().drafts.has(key)) store.edit(key, { to: new Map([[session, false]]) })
    openThread(key)
  }
  const showPage = (): void => {
    if (thread !== undefined) store.go(PAGE, { view: 'threads', thread, opened: true })
    openPage()
  }

  return (
    <div className="dsh-session-peers-app dsh-session-peers-tab">
      <div className="dsh-session-peers-strip">
        {thread === undefined
          ? <b>{t('pageTitle')}</b>
          : (
            <Button className="dsh-session-peers-btn" size="sm" variant="outline" icon={<IconChevronLeftOutlineRegular size={14} />} onClick={() => { go({ opened: false }) }}>
              {t('threads')}
            </Button>
          )}
        {board !== undefined && failure !== undefined ? <span className="dsh-session-peers-stale" role="status">{t('stale')}</span> : null}
        <Button className="dsh-session-peers-btn" size="sm" variant="outline" icon={<LeaveIcon size={14} />} onClick={showPage}>{t('fullPage')}</Button>
      </div>
      {thread === undefined
        ? (
          <div className="dsh-session-peers-list" {...scroll}>
            {decisions.length === 0
              ? null
              : (
                <section className="dsh-session-peers-banner" aria-label={t('waitingForYou')}>
                  <b>{t('waitingForYou')}</b>
                  {decisions.map(decision => <DecisionCard key={`${decision.id}:${decision.revision}`} store={requests} decision={decision} />)}
                </section>
              )}
            <ThreadList
              threads={matchingThreads(t, own, place)}
              failure={failure}
              place={place}
              current={undefined}
              emptyKey={EMPTY_KEY[place.filter]}
              onFilter={(filter) => { go({ filter }) }}
              onOpen={openThread}
              onNew={startThread}
              onRetry={() => { void store.refresh() }}
            />
            <KeySection deps={{ keys, showMessage }} session={session} takesKey={takesKey} isVisible={isVisible} />
            {direct.length === 0
              ? null
              : (
                <section className="dsh-session-peers-direct">
                  <h2>{t('directMessages')}</h2>
                  {direct.map(entry => <FlowRow key={`${entry.direction} ${entry.id}`} entry={entry} />)}
                </section>
              )}
          </div>
        )
        : <Conversation store={store} surface={session} thread={thread} onBack={() => { go({ opened: false }) }} onSent={openThread} />}
    </div>
  )
}

/**
 * Bind the tab to the state of this browser tab.
 * @param deps - stores and actions owned by the plugin context.
 * @returns the component of the `sidebar.right.pane.tab` entry.
 */
export function createThreadsTab(deps: ThreadsTabDeps) {
  return function ThreadsTab({ t, sessionId, useTabInfo }: ThreadsTabProps) {
    const { store, requests, links } = deps
    const agents = useThreads(store, ({ board }) => board?.agents)
    // The body stays mounted while the sidebar is collapsed; then it must not poll.
    const { visible } = useTabInfo().tab
    useEffect(() => visible ? store.watch() : undefined, [store, visible])
    useEffect(() => visible ? requests.cover() : undefined, [requests, visible])
    return <UiProvider t={t} agents={agents} links={links}><Tab {...deps} key={sessionId} session={sessionId} isVisible={visible} /></UiProvider>
  }
}
