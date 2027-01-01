/**
 * One message as a row: in the view of an agent and in the tab from the side of that agent, in the log with its
 * sender in front.
 *
 * @module dsh-session-peers/client/MessageRow
 */

import { memo, useEffect, useRef, useState } from 'react'
import { extractMarkdownPlainText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Author, FlowEntry, MessageEntry } from '../types.ts'
import { Avatar } from './Avatar.tsx'
import { ExternalTag, Outside, VIA } from './External.tsx'
import { DirectIcon, EveryoneIcon, KeyIcon, ReceivedIcon, SentIcon, ThreadsIcon, ToIcon } from './icons.tsx'
import { AuthorChip, AuthorName, Count, SessionNames, StateTag, useKnown } from './SessionName.tsx'
import { clock, counted, PeerText, useUi } from './ui.tsx'

/** More than three lines can hold; the rest of a long text stays out of the document until it is opened. */
const PREVIEW_LENGTH = 800

/** The beginning of a message as one paragraph of at most three lines. */
const Preview = memo(function Preview({ text, onCut }: { readonly text: string; readonly onCut: (isCut: boolean) => void }) {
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
})

/** Where a message stands and what it says: its beginning, and all of it on request. */
function Body({ entry: { author, thread, copy, text }, onOpenThread }: {
  readonly entry: MessageEntry
  readonly onOpenThread: ((id: string) => void) | undefined
}) {
  const { t } = useUi()
  const [whole, setWhole] = useState(false)
  const [isCut, setIsCut] = useState(false)
  const place = author.kind === 'external'
    ? <p className="dsh-session-peers-place"><KeyIcon size={14} /><span>{t(VIA[author.via].sent)}{t('withKey')}</span></p>
    : thread === null
      ? <p className="dsh-session-peers-place"><DirectIcon size={14} /><span>{t('directMessage')}</span></p>
      : (
        <button type="button" className="dsh-session-peers-place" aria-label={t('openThread', { title: thread.title })} onClick={() => { onOpenThread?.(thread.id) }}>
          <ThreadsIcon size={14} />
          <span>{thread.title}</span>
        </button>
      )
  return (
    <div className="dsh-session-peers-flow-body">
      {onOpenThread === undefined ? null : place}
      {copy ? <p className="dsh-session-peers-copy">{t('copyNote')}</p> : null}
      {text === '' ? null : whole ? <PeerText text={text} /> : <Preview text={text} onCut={setIsCut} />}
      {isCut
        ? <button type="button" className="dsh-session-peers-more" aria-expanded={whole} onClick={() => { setWhole(!whole) }}>{t(whole ? 'showLess' : 'showAll')}</button>
        : null}
    </div>
  )
}

/**
 * For whom a message is meant, and who has a post that names nobody: in the row of an agent some of the names, in the
 * log their number. A post that only closed or reopened its thread says that instead.
 */
function Receivers({ entry: { text, change, deliveries, audience, reached }, inLog = false }: {
  readonly entry: MessageEntry
  readonly inLog?: boolean
}) {
  const { t } = useUi()
  if (text === '') return <span className="dsh-session-peers-done">{t(change === 'reopened' ? 'reopenedThread' : 'resolvedThread')}</span>
  const lead = inLog ? <span role="img" aria-label={t('logTo')}><ToIcon size={14} /></span> : t('flowTo')
  if (deliveries.length > 0) {
    return (
      <>
        <SessionNames lead={lead} stops={deliveries} />
        {audience === 'all'
          ? <span className="dsh-session-peers-also" title={t('scopeAll')}><EveryoneIcon size={13} />{t('otherAgents')}</span>
          : null}
      </>
    )
  }
  if (audience === 'human') return <span className="dsh-session-peers-lead"><span>{lead}</span><AuthorChip who={{ kind: 'human' }} /></span>
  const scope = t(audience === 'all' ? 'scopeAll' : 'scopeThread')
  const Icon = audience === 'all' ? EveryoneIcon : ThreadsIcon
  const stops = reached.map(id => ({ session: { id, title: null } }))
  return (
    <>
      <span className="dsh-session-peers-lead">
        <span>{lead}</span>
        <span className="dsh-session-peers-everyone" title={scope}><Icon size={14} />{t(audience === 'all' ? 'allAgents' : 'everybodyInThread')}</span>
      </span>
      {reached.length === 0
        ? <span className={inLog ? 'dsh-session-peers-also' : undefined}>{t('notDelivered')}</span>
        : inLog
          ? <Count ids={reached} text={counted(t, reached.length, 'inLogOne', 'inLogMany')} hint={t('deliveredHint')} note={`${scope} ${t('haveIt')}`} />
          : <><span title={t('deliveredHint')}>{t('deliveredTo')}</span><SessionNames stops={stops} /></>}
    </>
  )
}

/** The name of a key where an agent has its chip. It is no link: nobody knows who sent the message. */
function ExternalChip({ name }: { readonly name: string }) {
  return (
    <span className="dsh-session-peers-stop">
      <span className="dsh-session-peers-session" data-kind="external" title={name}><Outside size={18} /><span>{name}</span></span>
    </span>
  )
}

function KnownAvatar({ who }: { readonly who: Author }) {
  return <Avatar who={useKnown(who)} />
}

/**
 * Render one message that an agent sent or received.
 * @param props.entry - the message.
 * @param props.onOpenThread - called with the thread of a post; absent under a heading that says "direct messages".
 * @returns the row.
 */
export function FlowRow({ entry, onOpenThread }: { readonly entry: FlowEntry; readonly onOpenThread?: (id: string) => void }) {
  const { t, now } = useUi()
  const { direction, author, text, deliveries } = entry
  const isSent = direction === 'sent'
  const Icon = isSent ? SentIcon : ReceivedIcon
  return (
    <article className="dsh-session-peers-flow" data-direction={direction}>
      <span role="img" aria-label={t(direction)} title={t(direction)}><Icon /></span>
      <div className="dsh-session-peers-route">
        {isSent
          ? null
          : author.kind === 'external'
            ? <><span className="dsh-session-peers-lead"><span>{t('flowFrom')}</span><ExternalChip name={author.name} /></span><ExternalTag t={t} /></>
            : text === '' ? <AuthorChip who={author} /> : <span className="dsh-session-peers-lead"><span>{t('flowFrom')}</span><AuthorChip who={author} /></span>}
        {isSent || text === '' ? <Receivers entry={entry} /> : null}
      </div>
      <span className="dsh-session-peers-flow-end">
        {isSent ? null : deliveries.map(({ session, state }) => <StateTag key={session.id} state={state} />)}
        <time dateTime={new Date(entry.time).toISOString()}>{clock(entry.time, now)}</time>
      </span>
      <Body entry={entry} onOpenThread={onOpenThread} />
    </article>
  )
}

/**
 * Render one message of the log, which stands under the heading of its day.
 * @param props.entry - the message.
 * @param props.onOpenThread - called with the thread of a post. Pass a stable function.
 * @returns the row.
 */
export const LogRow = memo(function LogRow({ entry, onOpenThread }: {
  readonly entry: MessageEntry
  readonly onOpenThread: (id: string) => void
}) {
  const { t } = useUi()
  const { author } = entry
  return (
    <article className="dsh-session-peers-log" data-message={entry.id}>
      {author.kind === 'external' ? <Outside size={28} /> : <KnownAvatar who={author} />}
      <div className="dsh-session-peers-route">
        {author.kind === 'external' ? <><b title={author.name}>{author.name}</b><ExternalTag t={t} /></> : <AuthorName who={author} />}
        <Receivers entry={entry} inLog />
      </div>
      <span className="dsh-session-peers-flow-end">
        <time dateTime={new Date(entry.time).toISOString()}>{clock(entry.time, entry.time)}</time>
      </span>
      <Body entry={entry} onOpenThread={onOpenThread} />
    </article>
  )
})
