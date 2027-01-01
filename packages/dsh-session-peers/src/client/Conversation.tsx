/**
 * One thread: its posts with their measured reach, and the composer. It opens at the newest post, keeps
 * its position while posts arrive, and reports what the Human has really had on screen.
 *
 * @module dsh-session-peers/client/Conversation
 */

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import {
  Button, IconChevronLeftOutlineRegular, IconChevronUpOutlineRegular, IconClockOutlineRegular, IconEyeOutlineRegular,
  IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DeliveryState, DeliveryView, PostView, SessionLabel, ThreadPayload, ThreadView } from '../types.ts'
import { Avatar, Avatars } from './Avatar.tsx'
import { Composer } from './Composer.tsx'
import { WokeIcon } from './icons.tsx'
import type { PeersLocaleKey } from './locales.ts'
import { isNewThread, stateKey, useThreads } from './threads-store.ts'
import type { ThreadsStore } from './threads-store.ts'
import { clock, counted, duration, nameOf, Pending, PeerText, titleOf, useUi } from './ui.tsx'

/** Distance to the end, in pixels, that still counts as being there. */
const AT_END_PX = 24

/** Files named in the header; the rest becomes a number. */
const MAX_FILES = 6

const STATE_TEXT = {
  waiting_for_step: { key: 'waitingForStep', Icon: IconClockOutlineRegular, tone: undefined },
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
function Reach({ post: { deliveries, reach } }: { readonly post: PostView }) {
  const { t, agents } = useUi()
  const names = (ids: readonly string[]): string =>
    ids.map(id => titleOf(t, agents.get(id) ?? { id, title: null })).join(', ')
  const counts = [
    { ids: reach.inLog, text: counted(t, reach.inLog.length, 'inLogOne', 'inLogMany'), Icon: IconEyeOutlineRegular },
    { ids: reach.nextStep, text: counted(t, reach.nextStep.length, 'nextStepOne', 'nextStepMany'), Icon: IconClockOutlineRegular },
    { ids: reach.nextRun, text: counted(t, reach.nextRun.length, 'nextRunOne', 'nextRunMany'), Icon: IconClockOutlineRegular },
  ].filter(({ ids }) => ids.length > 0)
  if (counts.length === 0 && deliveries.length === 0) return null
  return (
    <div className="dsh-session-peers-reach">
      {grouped(deliveries).map(([key, { delivery: { state, woke, problem }, sessions }]) => {
        const text = STATE_TEXT[state]
        const isWoken = woke && (state === 'queued' || state === 'in_log')
        const Icon = isWoken ? WokeIcon : text.Icon
        const line = t(isWoken ? 'woke' : text.key, { names: sessions.map(session => titleOf(t, session)).join(', ') })
        return (
          <span key={key} data-tone={text.tone}>
            <Icon size={13} />
            {problem === null ? line : t('withReason', { text: line, reason: problem.message })}
          </span>
        )
      })}
      {counts.map(({ ids, text, Icon }) => <span key={text} title={names(ids)}><Icon size={13} />{text}</span>)}
    </div>
  )
}

const Post = memo(function Post({ post }: { readonly post: PostView }) {
  const { t, now } = useUi()
  const name = nameOf(t, post.author)
  return (
    <>
      {post.text === '' ? null : (
        <article className="dsh-session-peers-post">
          <Avatar who={post.author} size={32} />
          <div>
            <header>
              <b>{name}</b>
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
          {t('wroteBefore', { name: titleOf(t, session), file: file.label, time: duration(t, time, post.time) })}
        </p>
      ))}
      {post.change === null ? null : <p className="dsh-session-peers-event">{t(post.change === 'resolved' ? 'resolvedBy' : 'reopenedBy', { name })}</p>}
    </>
  )
})

/**
 * Find how far the Human has read, without a gap.
 * @returns the last post after which nothing new was skipped, and the first new one that was not on screen yet.
 */
function readUpTo({ posts, thread }: ThreadPayload, shown: ReadonlySet<string>): { seq?: number; next?: string } {
  let start = posts.length
  for (let left = thread.unread; left > 0; start--) {
    const post = posts[start - 1]
    // The first new post is on an older page.
    if (post === undefined) return {}
    if (post.author.kind === 'agent') left--
  }
  const fresh = posts.slice(start)
  const gap = fresh.findIndex(({ id, author }) => author.kind === 'agent' && !shown.has(id))
  const last = gap === -1 ? fresh.at(-1) : fresh[gap - 1]
  const next = gap === -1 ? undefined : fresh[gap]
  return { ...last === undefined ? {} : { seq: last.seq }, ...next === undefined ? {} : { next: next.id } }
}

function Posts({ store, surface, payload }: { readonly store: ThreadsStore; readonly surface: string; readonly payload: ThreadPayload }) {
  const { t } = useUi()
  const { posts, before, thread } = payload
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const scrollKey = `${surface} conversation`
  /** Distance from the end; the end is what stays in place when older posts come in above. */
  const distance = useRef(store.scroll.get(scrollKey) ?? 0)
  const shown = useRef(new Set<string>())
  const [unreadAbove, setUnreadAbove] = useState<string | undefined>(undefined)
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

  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null || content.current === null) return
    // New posts, a taller composer and late layout all change a height. Only somebody at the end moves with it.
    const observer = new ResizeObserver(() => {
      if (distance.current <= AT_END_PX) element.scrollTop = element.scrollHeight
      else if (element.clientHeight > 0) distance.current = element.scrollHeight - element.clientHeight - element.scrollTop
    })
    observer.observe(element)
    observer.observe(content.current)
    return () => { observer.disconnect() }
  }, [])

  useEffect(() => {
    const root = scroller.current
    if (root === null) return
    const observer = new IntersectionObserver((entries) => {
      if (document.visibilityState !== 'visible') return
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting && target instanceof HTMLElement && target.dataset['end'] !== undefined) shown.current.add(target.dataset['end'])
      }
      const { seq, next } = readUpTo(payload, shown.current)
      if (seq !== undefined) void store.markSeen(thread.id, seq)
      const target = next === undefined ? null : root.querySelector(`[data-end="${CSS.escape(next)}"]`)
      setUnreadAbove(target !== null && target.getBoundingClientRect().top < root.getBoundingClientRect().top ? next : undefined)
    }, { root })
    // The end of a post counts, so that a long one is not read before the Human got there.
    for (const end of root.querySelectorAll('[data-end]')) observer.observe(end)
    return () => { observer.disconnect() }
  }, [store, thread.id, payload])

  const onScroll = (): void => {
    const element = scroller.current
    if (element === null || element.clientHeight === 0) return
    distance.current = element.scrollHeight - element.clientHeight - element.scrollTop
    store.scroll.set(scrollKey, distance.current)
  }
  const loadOlder = async (): Promise<void> => {
    setLoading(true)
    await store.loadOlder(thread.id)
    setLoading(false)
  }

  return (
    <div ref={scroller} className="dsh-session-peers-posts" role="log" aria-label={thread.title} tabIndex={0} onScroll={onScroll}>
      {unreadAbove === undefined
        ? null
        : (
          <Button
            className="dsh-session-peers-btn dsh-session-peers-jump"
            variant="outline"
            icon={<IconChevronUpOutlineRegular size={14} />}
            onClick={() => { scroller.current?.querySelector(`[data-post="${CSS.escape(unreadAbove)}"]`)?.scrollIntoView({ block: 'start' }) }}
          >{t('unreadAbove')}</Button>
        )}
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
            <i className="dsh-session-peers-end" data-end={post.id} />
          </div>
        ))}
      </div>
    </div>
  )
}

function ThreadHeader({ store, thread, onBack }: { readonly store: ThreadsStore; readonly thread: ThreadView; readonly onBack: () => void }) {
  const { t } = useUi()
  const change = useThreads(store, () => store.draft(stateKey(thread.id)))
  const isOpen = thread.state === 'open'
  return (
    <header className="dsh-session-peers-conversation-head">
      <BackButton onBack={onBack} />
      <h2>{thread.title}</h2>
      <div className="dsh-session-peers-meta">
        <span className="dsh-session-peers-tag" data-tone={isOpen ? 'open' : undefined}>{t(thread.state)}</span>
        <Avatars authors={thread.participants} />
        {thread.files.slice(0, MAX_FILES).map(({ path, label }) => <span key={path} className="dsh-session-peers-chip" title={path}>{label}</span>)}
        {thread.files.length > MAX_FILES
          ? <span className="dsh-session-peers-chip" title={thread.files.map(({ path }) => path).join('\n')}>+{thread.files.length - MAX_FILES}</span>
          : null}
        <Button
          className="dsh-session-peers-btn dsh-session-peers-resolve"
          size="sm"
          variant="ghost"
          disabled={change.sending}
          onClick={() => { void store.setResolved(thread.id, isOpen) }}
        >{t(isOpen ? 'resolve' : 'reopen')}</Button>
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
