/**
 * One thread: its posts with their measured reach, and the composer. It opens at the newest post, keeps
 * its position while posts arrive, and reports what the Human has really had on screen.
 *
 * @module dsh-session-peers/client/Conversation
 */

import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType, RefObject } from 'react'
import {
  Button, IconChevronLeftOutlineRegular, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconClockOutlineRegular, IconEyeOutlineRegular,
  IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DeliveryState, DeliveryView, PostView, SessionLabel, ThreadPayload, ThreadView } from '../types.ts'
import { Avatar, Avatars } from './Avatar.tsx'
import { Composer } from './Composer.tsx'
import { WokeIcon } from './icons.tsx'
import type { PeersLocaleKey } from './locales.ts'
import { AuthorName, Count, SessionLink } from './SessionName.tsx'
import { isNewThread, stateKey, useThreads } from './threads-store.ts'
import type { ThreadsStore } from './threads-store.ts'
import { baseName, clock, counted, duration, nameOf, Pending, PeerText, Sentence, titleOf, useUi } from './ui.tsx'

/** Distance to the end, in pixels, that still counts as being there. */
const AT_END_PX = 24

/** Files named in the header; the rest becomes a number. */
const MAX_FILES = 6

const STATE_TEXT = {
  waiting_for_step: { key: 'waitingForStep', Icon: IconClockOutlineRegular, tone: undefined },
  waits_for_run: { key: 'waitingForRun', Icon: IconClockOutlineRegular, tone: undefined },
  sending: { key: 'sendingTo', Icon: IconClockOutlineRegular, tone: undefined },
  queued: { key: 'delivered', Icon: IconEyeOutlineRegular, tone: undefined },
  in_log: { key: 'delivered', Icon: IconEyeOutlineRegular, tone: undefined },
  awaiting_human: { key: 'awaitingHuman', Icon: IconClockOutlineRegular, tone: 'warn' },
  rejected: { key: 'rejectedFor', Icon: IconWarningOutlineRegular, tone: undefined },
  expired: { key: 'expiredFor', Icon: IconWarningOutlineRegular, tone: 'warn' },
  failed: { key: 'failedFor', Icon: IconWarningOutlineRegular, tone: 'error' },
  not_sent: { key: 'notSentTo', Icon: IconWarningOutlineRegular, tone: 'warn' },
  unknown: { key: 'unknownFor', Icon: IconWarningOutlineRegular, tone: 'warn' },
} as const satisfies Record<DeliveryState, { key: PeersLocaleKey; Icon: ComponentType<IconProps>; tone: 'warn' | 'error' | undefined }>

/** Deliveries with the same outcome share one entry. */
function grouped(deliveries: readonly DeliveryView[]) {
  const groups = new Map<string, { readonly delivery: DeliveryView; readonly sessions: SessionLabel[] }>()
  for (const delivery of deliveries) {
    const key = [delivery.state, delivery.woke, delivery.problem?.message].join()
    const group = groups.get(key) ?? { delivery, sessions: [] }
    group.sessions.push(delivery.session)
    groups.set(key, group)
  }
  return [...groups]
}

/** What is known about who has the post. It never says that an agent read or understood it. */
function Reach({ post: { deliveries, reach: { inLog, nextStep, nextRun } } }: { readonly post: PostView }) {
  const { t } = useUi()
  if (deliveries.length + inLog.length + nextStep.length + nextRun.length === 0) return null
  return (
    <div className="dsh-session-peers-reach">
      {grouped(deliveries).map(([key, { delivery: { state, woke, problem }, sessions }]) => {
        const text = STATE_TEXT[state]
        const isWoken = woke && (state === 'queued' || state === 'in_log')
        const Icon = isWoken ? WokeIcon : text.Icon
        const line = (
          <Sentence id={isWoken ? 'woke' : text.key} slot="names">
            {sessions.map((session, at) => <Fragment key={session.id}>{at === 0 ? null : ', '}<SessionLink session={session} /></Fragment>)}
          </Sentence>
        )
        return (
          <span key={key} data-tone={text.tone}>
            <Icon size={13} />
            <span>{problem === null ? line : <Sentence id="withReason" slot="text" params={{ reason: problem.message }}>{line}</Sentence>}</span>
          </span>
        )
      })}
      <Count ids={inLog} text={counted(t, inLog.length, 'inLogOne', 'inLogMany')} hint={t('deliveredHint')} note={t('haveIt')} Icon={IconEyeOutlineRegular} />
      <Count ids={nextStep} text={counted(t, nextStep.length, 'nextStepOne', 'nextStepMany')} Icon={IconClockOutlineRegular} />
      <Count ids={nextRun} text={counted(t, nextRun.length, 'nextRunOne', 'nextRunMany')} Icon={IconClockOutlineRegular} />
    </div>
  )
}

const Post = memo(function Post({ post }: { readonly post: PostView }) {
  const { t, now } = useUi()
  const { author } = post
  const name = nameOf(t, author)
  return (
    <>
      {post.text === '' ? null : (
        <article className="dsh-session-peers-post">
          <Avatar who={author} size={32} />
          <div>
            <header>
              <AuthorName who={author} />
              <time dateTime={new Date(post.time).toISOString()}>{clock(post.time, now)}</time>
            </header>
            {post.copy ? <p className="dsh-session-peers-copy">{t('copyNote')}</p> : null}
            <PeerText text={post.text} />
            <Reach post={post} />
          </div>
        </article>
      )}
      {post.concerned.map(({ session, file, time }) => (
        <p key={`${session.id} ${file.path}`} className="dsh-session-peers-event" title={file.path}>
          {t('wroteBefore', { name: titleOf(t, session), file: baseName(file.label), time: duration(t, time, post.time) })}
        </p>
      ))}
      {post.change === null ? null : <p className="dsh-session-peers-event">{t(post.change === 'resolved' ? 'resolvedBy' : 'reopenedBy', { name })}</p>}
    </>
  )
})

/**
 * @returns index of the first post that is new to the Human: the number of posts when there is none, and -1
 * when it is on an older page.
 */
function firstNewIndex({ posts, thread }: ThreadPayload): number {
  let left = thread.unread
  if (left === 0) return posts.length
  return posts.findLastIndex(({ author }) => author.kind === 'agent' && --left === 0)
}

type Side = 'above' | 'below'

/** Leads to the first new post that is out of sight. */
function JumpRow({ side, row, onClick }: { readonly side: Side; readonly row?: RefObject<HTMLDivElement | null>; readonly onClick: () => void }) {
  const { t } = useUi()
  const Icon = side === 'above' ? IconChevronUpOutlineRegular : IconChevronDownOutlineRegular
  return (
    <div ref={row} className="dsh-session-peers-jump" data-side={side}>
      <Button className="dsh-session-peers-btn" size="sm" icon={<Icon size={14} />} onClick={onClick}>{t(side === 'above' ? 'unreadAbove' : 'unreadBelow')}</Button>
    </div>
  )
}

function Posts({ store, surface, payload }: { readonly store: ThreadsStore; readonly surface: string; readonly payload: ThreadPayload }) {
  const { t } = useUi()
  const { posts, before, thread } = payload
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const scrollKey = `${surface} conversation`
  /** Distance from the end; the end is what stays in place when older posts come in above. */
  const distance = useRef(store.scroll.get(scrollKey) ?? 0)
  /** Size of the list when its position was taken over last; empty while it is not on screen. */
  const settledSize = useRef('')
  const rowAbove = useRef<HTMLDivElement>(null)
  const rowHeight = useRef(0)
  /** `seq` of the newest post at the moment the first new one was on screen: up to there the Human reads downwards. */
  const readable = useRef(0)
  const current = useRef(payload)
  /** Where the first new post is, when none of it is on screen. */
  const [side, setSide] = useState<Side | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const firstId = posts[0]?.id
  const last = posts.at(-1)
  const lastOwn = useRef(last?.id)

  useLayoutEffect(() => {
    const element = scroller.current
    if (element !== null) element.scrollTop = element.scrollHeight - element.clientHeight - distance.current
  }, [firstId])

  useLayoutEffect(() => {
    // What the Human just sent must be on screen, wherever he was reading.
    if (last?.author.kind !== 'human' || last.id === lastOwn.current) return
    lastOwn.current = last.id
    distance.current = 0
    if (scroller.current !== null) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [last])

  // Positions instead of an IntersectionObserver: that one reports nothing about a post a quick scroll skipped.
  const look = useCallback((): void => {
    const root = scroller.current
    if (root === null || root.clientHeight === 0 || document.visibilityState !== 'visible') return
    const { posts, thread } = current.current
    const first = firstNewIndex(current.current)
    const items = [...root.querySelectorAll('[data-post]')].map(item => item.getBoundingClientRect())
    const start = items[Math.max(first, 0)]?.top
    if (first === posts.length || start === undefined) {
      setSide(undefined)
      return
    }
    const firstNew = posts[first]
    // One pixel more, because scroll positions are rounded.
    const { top, bottom } = root.getBoundingClientRect()
    if (firstNew !== undefined && start >= top - 1 && start < bottom) readable.current = posts.at(-1)?.seq ?? 0
    // Posts that came later have a first new one of their own, which must be on screen too.
    const isReading = firstNew !== undefined && firstNew.seq <= readable.current
    if (isReading) {
      // The end of a post counts, so that a long one is not read before the Human got there.
      const last = posts[items.findLastIndex(item => item.bottom <= bottom + 1)]
      if (last !== undefined && last.seq >= firstNew.seq) void store.markSeen(thread.id, Math.min(last.seq, readable.current))
    }
    // At the end the list is about to follow the new post, so a row would only flash.
    const isBelow = start >= bottom && distance.current > AT_END_PX
    if (isReading) setSide(undefined)
    else setSide(start < top ? 'above' : isBelow ? 'below' : undefined)
  }, [store])

  useLayoutEffect(() => {
    // Before the observer below can run: it must not look at new posts with the old list.
    current.current = payload
  }, [payload])

  useEffect(look, [look, payload])

  useLayoutEffect(() => {
    // The row above pushes the posts down; what the Human reads must not move.
    const height = rowAbove.current?.offsetHeight ?? 0
    if (scroller.current !== null) scroller.current.scrollTop += height - rowHeight.current
    rowHeight.current = height
  }, [side])

  const settle = useCallback((): void => {
    const element = scroller.current
    if (element === null) return
    const { scrollHeight, clientHeight } = element
    const size = clientHeight === 0 ? '' : `${scrollHeight} ${clientHeight}`
    const isResized = size !== settledSize.current
    settledSize.current = size
    if (size === '') return
    // New posts, a taller composer and late layout all change the size, and somebody at the end moves with it.
    // The browser then scrolls too (clamping, scroll anchoring), and its event comes before the observer's:
    // only a scroll at unchanged size is the Human leaving the end.
    if (isResized && distance.current <= AT_END_PX) element.scrollTop = scrollHeight
    distance.current = scrollHeight - clientHeight - element.scrollTop
    store.scroll.set(scrollKey, distance.current)
    look()
  }, [store, scrollKey, look])

  useLayoutEffect(() => {
    if (scroller.current === null || content.current === null) return
    const observer = new ResizeObserver(settle)
    observer.observe(scroller.current)
    observer.observe(content.current)
    document.addEventListener('visibilitychange', look)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', look)
    }
  }, [settle, look])

  const loadOlder = async (): Promise<void> => {
    setLoading(true)
    await store.loadOlder(thread.id)
    setLoading(false)
  }

  const showFirstNew = (): void => {
    const first = posts[Math.max(firstNewIndex(payload), 0)]
    if (first !== undefined) scroller.current?.querySelector(`[data-post="${CSS.escape(first.id)}"]`)?.scrollIntoView({ block: 'start' })
  }

  return (
    <>
      {side === 'above' ? <JumpRow side={side} row={rowAbove} onClick={showFirstNew} /> : null}
      <div ref={scroller} className="dsh-session-peers-posts" role="log" aria-label={thread.title} tabIndex={0} onScroll={settle}>
        <div ref={content}>
          {before === null
            ? null
            : (
              <Button className="dsh-session-peers-btn dsh-session-peers-older" variant="outline" disabled={loading} onClick={() => { void loadOlder() }}>
                {t(loading ? 'loadingData' : 'olderPosts')}
              </Button>
            )}
          {posts.map(post => (
            <div key={post.id} data-post={post.id}>
              <Post post={post} />
            </div>
          ))}
        </div>
      </div>
      {side === 'below' ? <JumpRow side={side} onClick={showFirstNew} /> : null}
    </>
  )
}

function ThreadHeader({ store, thread, onBack }: { readonly store: ThreadsStore; readonly thread: ThreadView; readonly onBack: () => void }) {
  const { t } = useUi()
  const change = useThreads(store, () => store.draft(stateKey(thread.id)))
  const isOpen = thread.state === 'open'
  return (
    <header className="dsh-session-peers-conversation-head">
      <BackButton onBack={onBack} />
      <div className="dsh-session-peers-heading">
        <h2>{thread.title}</h2>
        <Button
          className="dsh-session-peers-btn dsh-session-peers-resolve"
          size="sm"
          variant="ghost"
          disabled={change.sending}
          onClick={() => { void store.setResolved(thread.id, isOpen) }}
        >{t(isOpen ? 'resolve' : 'reopen')}</Button>
      </div>
      <div className="dsh-session-peers-meta">
        <span className="dsh-session-peers-tag" data-tone={isOpen ? 'open' : undefined}>{t(thread.state)}</span>
        <Avatars authors={thread.participants} />
        {thread.files.slice(0, MAX_FILES).map(({ path, label }) => <span key={path} className="dsh-session-peers-chip" title={path}>{label}</span>)}
        {thread.files.length > MAX_FILES
          ? <span className="dsh-session-peers-chip" title={thread.files.map(({ path }) => path).join('\n')}>+{thread.files.length - MAX_FILES}</span>
          : null}
      </div>
      {change.failure === undefined
        ? null
        : (
          <p className="dsh-session-peers-error" role="alert">
            {t(change.failure.code === undefined ? 'postNoAnswer' : 'postRefused', { message: change.failure.message })}
          </p>
        )}
    </header>
  )
}

/** Shown only by the page, and only where the list has no room next to the conversation. */
function BackButton({ onBack }: { readonly onBack: () => void }) {
  const { t } = useUi()
  return (
    <Button className="dsh-session-peers-btn dsh-session-peers-back" size="sm" variant="outline" icon={<IconChevronLeftOutlineRegular size={14} />} onClick={onBack}>
      {t('threads')}
    </Button>
  )
}

/**
 * Render one thread, or the form for a new one.
 * @param props.store - the store of the plugin.
 * @param props.surface - surface whose scroll position is kept.
 * @param props.thread - thread id, or the key of a new thread.
 * @param props.onBack - returns to the list.
 * @param props.onSent - called with the id of the thread after the Human posted.
 * @returns the conversation.
 */
export function Conversation({ store, surface, thread, onBack, onSent }: {
  readonly store: ThreadsStore
  readonly surface: string
  readonly thread: string
  readonly onBack: () => void
  readonly onSent: (threadId: string) => void
}) {
  const { t } = useUi()
  const isNew = isNewThread(thread)
  const loaded = useThreads(store, ({ conversations }) => conversations.get(thread))
  useEffect(() => isNew ? undefined : store.showThread(thread), [store, thread, isNew])

  if (isNew) {
    return (
      <section className="dsh-session-peers-conversation">
        <header className="dsh-session-peers-conversation-head"><BackButton onBack={onBack} /><h2>{t('newThreadTitle')}</h2></header>
        <p className="dsh-session-peers-posts dsh-session-peers-new-hint">{t('newThreadHint')}</p>
        <Composer key={thread} store={store} thread={thread} participants={[]} onSent={onSent} />
      </section>
    )
  }
  const payload = loaded?.data
  if (payload === undefined) {
    return (
      <section className="dsh-session-peers-conversation">
        <header className="dsh-session-peers-conversation-head"><BackButton onBack={onBack} /></header>
        <div className="dsh-session-peers-posts"><Pending failure={loaded?.failure} onRetry={() => { void store.refresh() }} /></div>
      </section>
    )
  }
  return (
    <section className="dsh-session-peers-conversation">
      <ThreadHeader store={store} thread={payload.thread} onBack={onBack} />
      <Posts key={`posts ${thread}`} store={store} surface={surface} payload={payload} />
      <Composer key={thread} store={store} thread={thread} participants={payload.thread.participants} onSent={onSent} />
    </section>
  )
}
