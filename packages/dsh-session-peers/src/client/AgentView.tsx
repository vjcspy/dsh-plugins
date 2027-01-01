/**
 * One agent: what it works on, and everything it sent and received.
 *
 * @module dsh-session-peers/client/AgentView
 */

import { useEffect, useId, useRef, useState } from 'react'
import { Button, extractMarkdownPlainText, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AgentView as Agent, DeliveryState, FlowEntry } from '../types.ts'
import { Avatar } from './Avatar.tsx'
import { LeaveIcon, ReceivedIcon, SentIcon } from './icons.tsx'
import type { PeersLocaleKey } from './locales.ts'
import { useThreads } from './threads-store.ts'
import type { Place, ThreadsStore } from './threads-store.ts'
import { activityText, asAuthor, clock, Empty, nameOf, PeerText, Pending, titleOf, useUi } from './ui.tsx'
import type { Translate } from './ui.tsx'

/** More than three lines can hold; the rest of a long text stays out of the document until it is opened. */
const PREVIEW_LENGTH = 800

/** A message that arrived needs no mark. */
const STATE_TAG = {
  waiting_for_step: 'tagNextStep',
  sending: 'tagSending',
  queued: undefined,
  in_log: undefined,
  awaiting_human: 'waitingForYou',
  rejected: 'tagRejected',
  expired: 'tagExpired',
  failed: 'tagFailed',
  not_sent: 'tagNotSent',
  unknown: 'tagUnknown',
} as const satisfies Record<DeliveryState, PeersLocaleKey | undefined>

function headingOf(t: Translate, { direction, thread, author, deliveries }: FlowEntry): string {
  if (thread !== null) {
    return direction === 'sent' ? t('flowThread', { title: thread.title }) : t('flowInThread', { name: nameOf(t, author), title: thread.title })
  }
  if (direction === 'received') return t('flowFrom', { name: nameOf(t, author) })
  return t('flowTo', { name: deliveries.map(({ session }) => titleOf(t, session)).join(', ') })
}

/** The beginning of a message as one paragraph of at most three lines. */
function Preview({ text, onCut }: { readonly text: string; readonly onCut: (isCut: boolean) => void }) {
  const paragraph = useRef<HTMLParagraphElement>(null)
  const plain = extractMarkdownPlainText(text).replace(/\s+/g, ' ').trim()
  const isLong = plain.length > PREVIEW_LENGTH
  useEffect(() => {
    const element = paragraph.current
    if (element === null) return
    // How much three lines hold depends on the width.
    const observer = new ResizeObserver(() => { onCut(isLong || element.scrollHeight > element.clientHeight) })
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [isLong, onCut])
  return <p ref={paragraph} className="dsh-session-peers-preview">{isLong ? plain.slice(0, PREVIEW_LENGTH) : plain}</p>
}

/**
 * Render one message that an agent sent or received.
 * @param props.entry - the message.
 * @param props.onOpenThread - called with the thread of a post.
 * @returns the row.
 */
export function FlowRow({ entry, onOpenThread }: { readonly entry: FlowEntry; readonly onOpenThread: (id: string) => void }) {
  const { t, now } = useUi()
  const [whole, setWhole] = useState(false)
  const [isCut, setIsCut] = useState(false)
  const { direction, thread, text } = entry
  const tags = new Set(entry.deliveries.flatMap(({ state }) => STATE_TAG[state] ?? []))
  const Icon = direction === 'sent' ? SentIcon : ReceivedIcon
  return (
    <article className="dsh-session-peers-flow" data-direction={direction}>
      <span role="img" aria-label={t(direction)} title={t(direction)}><Icon /></span>
      <div>
        {thread === null
          ? <b>{headingOf(t, entry)}</b>
          : <button type="button" onClick={() => { onOpenThread(thread.id) }}>{headingOf(t, entry)}</button>}
        {entry.copy ? <p className="dsh-session-peers-copy">{t('flowCopy')}</p> : null}
        {whole ? <PeerText text={text} /> : <Preview text={text} onCut={setIsCut} />}
        {isCut
          ? <button type="button" className="dsh-session-peers-more" aria-expanded={whole} onClick={() => { setWhole(!whole) }}>{t(whole ? 'showLess' : 'showAll')}</button>
          : null}
      </div>
      <span className="dsh-session-peers-flow-end">
        {[...tags].map(tag => <span key={tag} className="dsh-session-peers-tag" data-tone="warn">{t(tag)}</span>)}
        <time dateTime={new Date(entry.time).toISOString()}>{clock(entry.time, now)}</time>
      </span>
    </article>
  )
}

function Hero({ agent, openSession }: { readonly agent: Agent; readonly openSession: (id: string) => void }) {
  const { t, now } = useUi()
  const { goal, currentTasks, cwd, model } = agent
  const tasks = currentTasks === null ? t('tasksUnknown') : currentTasks.length === 0 ? t('noTask') : undefined
  return (
    <>
      <div className="dsh-session-peers-hero">
        <Avatar who={asAuthor(agent)} size={52} activity={agent.activity} />
        <div>
          <h2>{titleOf(t, agent)}</h2>
          <p>{activityText(t, agent, now)}</p>
        </div>
        <Button className="dsh-session-peers-btn" variant="outline" icon={<LeaveIcon />} onClick={() => { openSession(agent.id) }}>{t('openSession')}</Button>
      </div>
      <dl className="dsh-session-peers-profile">
        <dt>{t('goal')}</dt>
        <dd>{goal ?? <i>{t('goalUnknown')}</i>}</dd>
        <dt>{t('workingOn')}</dt>
        <dd>{tasks === undefined ? currentTasks?.map(task => <span key={task} className="dsh-session-peers-line">{task}</span>) : <i>{tasks}</i>}</dd>
        <dt>{t('folder')}</dt>
        <dd>{cwd ?? <i>{t('notKnown')}</i>}</dd>
        <dt>{t('model')}</dt>
        <dd>{model ?? <i>{t('notKnown')}</i>}</dd>
      </dl>
    </>
  )
}

/**
 * Render the view of one agent.
 * @param props.store - the store of the plugin.
 * @param props.id - Session id.
 * @param props.flow - filter of the messages.
 * @param props.onFlow - called with another filter.
 * @param props.onOpenThread - called with the thread of a post.
 * @param props.openSession - opens the Session itself.
 * @returns the view.
 */
export function AgentView({ store, id, flow, onFlow, onOpenThread, openSession }: {
  readonly store: ThreadsStore
  readonly id: string
  readonly flow: Place['flow']
  readonly onFlow: (flow: Place['flow']) => void
  readonly onOpenThread: (id: string) => void
  readonly openSession: (id: string) => void
}) {
  const { t, agents } = useUi()
  const segments = useId()
  const loaded = useThreads(store, state => state.agents.get(id))
  useEffect(() => store.showAgent(id), [store, id])
  const agent = agents.get(id) ?? loaded?.data?.agent
  const entries = loaded?.data?.entries.filter(({ direction }) => flow === 'all' || flow === direction)
  return (
    <>
      {agent === undefined ? null : <Hero agent={agent} openSession={openSession} />}
      <div className="dsh-session-peers-bar">
        <b>{t('agentMessages')}</b>
        <SegmentedControl
          id={segments}
          className="dsh-session-peers-segments"
          label={t('messagesToShow')}
          value={flow}
          options={[{ value: 'all', label: t('all') }, { value: 'sent', label: t('sent') }, { value: 'received', label: t('received') }]}
          onChange={onFlow}
        />
      </div>
      <div id={`${segments}-${flow}-panel`} role="tabpanel" aria-labelledby={`${segments}-${flow}`}>
        {entries === undefined ? <Pending failure={loaded?.failure} onRetry={() => { void store.refresh() }} /> : null}
        {entries?.length === 0 ? <Empty text={t('noMessages')} /> : null}
        {entries?.map(entry => <FlowRow key={`${entry.direction} ${entry.id}`} entry={entry} onOpenThread={onOpenThread} />)}
        {loaded?.data?.more === true ? <p className="dsh-session-peers-note">{t('olderNotListed')}</p> : null}
      </div>
    </>
  )
}
