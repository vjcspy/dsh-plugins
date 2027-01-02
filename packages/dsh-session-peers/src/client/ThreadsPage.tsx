/**
 * The full page "Agent Threads": header, navigation with the agents, and the view that is open.
 *
 * @module dsh-session-peers/client/ThreadsPage
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { IconClockOutlineRegular, IconSearchOutlineRegular, IconUsersOutlineRegular, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { Activity, AgentView as Agent, SharedFileView } from '../types.ts'
import { AgentView } from './AgentView.tsx'
import { Avatar } from './Avatar.tsx'
import { Conversation } from './Conversation.tsx'
import { FilesView, matchingFiles } from './FilesView.tsx'
import { FileIcon, KeyIcon, LogIcon, ThreadsIcon } from './icons.tsx'
import { KeysView } from './KeyList.tsx'
import type { KeyListDeps } from './KeyList.tsx'
import type { LOCALE_NAMESPACE } from './locales.ts'
import { MessagesView } from './MessagesView.tsx'
import { useRequests } from './requests-store.ts'
import type { RequestsStore } from './requests-store.ts'
import type { SessionLinks } from './session-links.ts'
import { useSessionState } from './SessionName.tsx'
import { matchingThreads, ThreadList } from './ThreadList.tsx'
import { newThread, PAGE, useKeptScroll, useThreads } from './threads-store.ts'
import type { Place, ThreadsStore, View } from './threads-store.ts'
import { activityText, asAuthor, baseName, Empty, titleOf, UiProvider, useUi } from './ui.tsx'
import { WaitingView } from './WaitingView.tsx'

/** Longest title the Host takes. */
const MAX_TITLE = 120

/** Order of the agents in the navigation: who works now comes first, and the order stays still while they work. */
const RANK = { running: 0, waiting_for_human: 1, idle: 2, stopped_by_human: 3, not_loaded: 4 } as const satisfies Record<Activity, number>

/** What the page needs from the plugin. */
export interface ThreadsPageDeps extends KeyListDeps {
  readonly store: ThreadsStore
  readonly requests: RequestsStore
  readonly links: SessionLinks
  /** The form of the configuration page; the switch in the header writes through it. */
  readonly settings: ConfigForm<{ readonly messaging?: boolean }>
}

/** Props the renderer binds for the page. */
export type ThreadsPageProps = PropsLocale<typeof LOCALE_NAMESPACE>

function MessagingSwitch({ settings, requests }: Pick<ThreadsPageDeps, 'settings' | 'requests'>) {
  const { t } = useUi()
  const { messaging } = useRequests(requests)
  const form = useSyncExternalStore(
    useCallback((listener: () => void) => settings.subscribe(listener), [settings]),
    () => settings.getSnapshot(),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const save = async (next: boolean): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const accepted = await settings.mutate([{ op: 'set', path: ['messaging'], value: next }], form.revision)
      if (!accepted) setError(t('refused'))
      void requests.read()
    } catch (failure: unknown) {
      setError(t('failed', { message: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dsh-session-peers-switch">
      <Switch
        label={t('mayMessage')}
        checked={form.value?.messaging ?? messaging ?? false}
        disabled={form.status !== 'ready' || !form.writable || busy}
        title={form.status === 'ready' && !form.writable ? t('readOnly') : undefined}
        onChange={(next) => { void save(next) }}
      />
      <span aria-hidden="true">{t('mayMessage')}</span>
      {error === undefined ? null : <span className="dsh-session-peers-error" role="alert">{error}</span>}
    </div>
  )
}

function Header({ store, requests, settings, place }: Pick<ThreadsPageDeps, 'store' | 'requests' | 'settings'> & { readonly place: Place }) {
  const { t, agents } = useUi()
  const waiting = useRequests(requests).requests.length
  const isStale = useThreads(store, ({ board, failure }) => board !== undefined && failure !== undefined)
  const count = (activity: Activity): number => [...agents.values()].filter(agent => agent.activity === activity).length
  const summary = [
    { count: count('running'), key: 'sumRunning' } as const,
    { count: count('idle'), key: 'sumIdle' } as const,
    { count: waiting, key: 'sumWaiting' } as const,
  ].filter(entry => entry.count > 0)
  return (
    <header className="dsh-session-peers-top">
      <h1>{t('pageTitle')}</h1>
      <span className="dsh-session-peers-summary">{summary.map(entry => t(entry.key, { count: entry.count })).join(', ')}</span>
      {isStale ? <span className="dsh-session-peers-stale" role="status">{t('stale')}</span> : null}
      <label className="dsh-session-peers-search">
        <IconSearchOutlineRegular />
        <input
          type="search"
          placeholder={t('search')}
          aria-label={t('search')}
          value={place.query}
          onChange={(event) => { store.go(PAGE, { query: event.target.value }) }}
        />
      </label>
      <MessagingSwitch settings={settings} requests={requests} />
    </header>
  )
}

function AgentRow({ agent, isCurrent, onOpen }: {
  readonly agent: Agent
  readonly isCurrent: boolean
  readonly onOpen: (id: string) => void
}) {
  const { t, now } = useUi()
  const state = useSessionState(agent.id)
  const text = state === 'archived' ? t('archived') : state === 'missing' ? t('unavailable') : activityText(t, agent, now)
  return (
    <button type="button" className="dsh-session-peers-agent" aria-current={isCurrent} onClick={() => { onOpen(agent.id) }}>
      <Avatar who={asAuthor(agent)} activity={agent.activity} />
      <span>
        <b>{titleOf(t, agent)}</b>
        <small title={text}>{text}</small>
      </span>
    </button>
  )
}

function AgentRows({ agents, current, onOpen }: {
  readonly agents: readonly Agent[]
  readonly current: string | undefined
  readonly onOpen: (id: string) => void
}) {
  return agents.map(agent => <AgentRow key={agent.id} agent={agent} isCurrent={agent.id === current} onOpen={onOpen} />)
}

function NavButton({ view, place, icon, label, short = label, count = 0, hint, tone, onOpen }: {
  readonly view: View
  readonly place: Place
  readonly icon: ReactNode
  readonly label: string
  /** Label where the navigation is a row of six entries. */
  readonly short?: string
  readonly count?: number
  /** What the number counts, where the label does not say it. */
  readonly hint?: string
  readonly tone?: 'new' | 'due'
  readonly onOpen: (view: View) => void
}) {
  const isCurrent = place.view === view || (view === 'agents' && place.view === 'agent')
  return (
    <button type="button" className={view === 'agents' ? 'dsh-session-peers-nav-agents' : undefined} aria-current={isCurrent} onClick={() => { onOpen(view) }}>
      {icon}
      <span className="dsh-session-peers-nav-long">{label}</span>
      <span className="dsh-session-peers-nav-short">{short}</span>
      {count === 0 ? null : <span className="dsh-session-peers-count" data-tone={tone} title={hint}>{count}</span>}
    </button>
  )
}

function Page({ store, requests, settings, keys, showMessage }: ThreadsPageDeps) {
  const { t, agents } = useUi()
  const board = useThreads(store, state => state.board)
  const failure = useThreads(store, state => state.failure)
  const place = useThreads(store, () => store.place(PAGE))
  const { requests: { length: waiting }, keys: { waiting: waitingKeys } } = useRequests(requests)
  useEffect(() => store.watch(), [store])
  useEffect(() => requests.cover(), [requests])

  const list = useKeptScroll<HTMLElement>(store, `${PAGE} list`)
  const pane = useKeptScroll<HTMLElement>(store, `${PAGE} ${place.view} ${place.agent ?? ''}`)
  const go = useCallback((change: Partial<Place>) => { store.go(PAGE, change) }, [store])
  const openThread = useCallback((thread: string) => { go({ view: 'threads', thread, opened: true }) }, [go])
  const openAgent = (agent: string): void => { go({ view: 'agent', agent }) }
  const retry = (): void => { void store.refresh() }

  const threads = matchingThreads(t, board?.threads, place)
  const first = threads?.[0]?.id
  // Once chosen, it stays: a list that gets sorted again must not change what the Human reads.
  useEffect(() => {
    if (place.thread === undefined && first !== undefined) go({ thread: first })
  }, [place.thread, first, go])

  const wanted = place.query.trim().toLowerCase()
  const shownAgents = [...agents.values()]
    .filter(agent => [titleOf(t, agent), agent.cwd ?? ''].some(text => text.toLowerCase().includes(wanted)))
    .sort((a, b) => RANK[a.activity] - RANK[b.activity] || titleOf(t, a).localeCompare(titleOf(t, b)))
  const currentAgent = place.view === 'agent' ? place.agent : undefined

  const ask = (file: SharedFileView): void => {
    const thread = newThread(file.path)
    if (!store.getSnapshot().drafts.has(thread)) {
      store.edit(thread, {
        title: t('askTitle', { file: baseName(file.label) }).slice(0, MAX_TITLE),
        files: [{ path: file.path, label: file.label }],
        to: new Map(file.writers.map(({ session }) => [session.id, true])),
      })
    }
    openThread(thread)
  }

  const views = {
    keys: () => <KeysView deps={{ keys, showMessage }} place={place} onFilter={(filter) => { go({ keys: filter }) }} />,
    waiting: () => <WaitingView store={requests} />,
    files: () => <FilesView files={matchingFiles(t, board?.files, place.query)} failure={failure} query={place.query} onAsk={ask} onRetry={retry} />,
    agents: () => <div className="dsh-session-peers-people"><AgentRows agents={shownAgents} current={undefined} onOpen={openAgent} /></div>,
    agent: () => place.agent === undefined
      ? null
      : (
        <AgentView
          key={place.agent}
          store={store}
          id={place.agent}
          flow={place.flow}
          onFlow={(flow) => { go({ flow }) }}
          onOpenThread={openThread}
        />
      ),
  }
  const nav = { place, onOpen: (view: View) => { go({ view, opened: false }) } }

  return (
    <div className="dsh-session-peers-app">
      <Header store={store} requests={requests} settings={settings} place={place} />
      <div className="dsh-session-peers-columns" data-view={place.view} data-opened={place.view === 'threads' && place.opened}>
        <nav className="dsh-session-peers-nav" aria-label={t('views')}>
          <NavButton {...nav} view="threads" icon={<ThreadsIcon />} label={t('threads')} count={board?.threads.filter(({ unread }) => unread > 0).length ?? 0} tone="new" />
          <NavButton {...nav} view="messages" icon={<LogIcon />} label={t('allMessages')} short={t('agentMessages')} />
          <NavButton {...nav} view="keys" icon={<KeyIcon />} label={t('keysForTools')} short={t('keysShort')} count={waitingKeys} hint={t('keysWaiting', { count: waitingKeys })} />
          <NavButton {...nav} view="waiting" icon={<IconClockOutlineRegular />} label={t('waitingForYou')} short={t('waitingShort')} count={waiting} tone="due" />
          <NavButton {...nav} view="files" icon={<FileIcon />} label={t('sharedFiles')} short={t('filesShort')} count={board?.files.length ?? 0} />
          <NavButton {...nav} view="agents" icon={<IconUsersOutlineRegular />} label={t('agents')} />
          <h2>{t('agents')}</h2>
          <AgentRows agents={shownAgents} current={currentAgent} onOpen={openAgent} />
        </nav>
        {place.view === 'threads'
          ? (
            <>
              <section className="dsh-session-peers-list" aria-label={t('threads')} {...list}>
                <ThreadList
                  threads={threads}
                  failure={failure}
                  place={place}
                  current={place.thread}
                  onFilter={(filter) => { go({ filter }) }}
                  onOpen={openThread}
                  onNew={() => { openThread(newThread('')) }}
                  onRetry={retry}
                />
              </section>
              {place.thread === undefined
                ? <section className="dsh-session-peers-conversation"><Empty icon={<ThreadsIcon size={28} />} text={t('selectThread')} /></section>
                : <Conversation store={store} surface={PAGE} thread={place.thread} onBack={() => { go({ opened: false }) }} onSent={openThread} />}
            </>
          )
          : place.view === 'messages'
            ? <MessagesView store={store} place={place} onKind={(kind) => { go({ kind }) }} onOpenThread={openThread} />
            : <section key={place.view} className="dsh-session-peers-pane" {...pane}>{views[place.view]()}</section>}
      </div>
    </div>
  )
}

/**
 * Bind the page to the state of this tab.
 * @param deps - stores and actions owned by the plugin context.
 * @returns the component of the `main` entry.
 */
export function createThreadsPage(deps: ThreadsPageDeps) {
  return function ThreadsPage({ t }: ThreadsPageProps) {
    const agents = useThreads(deps.store, ({ board }) => board?.agents)
    return <UiProvider t={t} agents={agents} links={deps.links}><Page {...deps} /></UiProvider>
  }
}
