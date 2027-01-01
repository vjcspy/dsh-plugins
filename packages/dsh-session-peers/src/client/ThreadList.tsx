/**
 * The list of threads: filter, button for a new one, and one card per thread.
 *
 * @module dsh-session-peers/client/ThreadList
 */

import { memo, useId } from 'react'
import { Button, extractMarkdownPlainText, IconPlusOutlineRegular, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ThreadView } from '../types.ts'
import type { Failure } from './api.ts'
import { Avatars } from './Avatar.tsx'
import type { PeersLocaleKey } from './locales.ts'
import type { Place } from './threads-store.ts'
import { counted, Empty, nameOf, Pending, since, useUi } from './ui.tsx'
import type { Translate } from './ui.tsx'

const EMPTY_KEY = {
  open: 'noOpenThreads', resolved: 'noResolvedThreads', all: 'noThreads',
} as const satisfies Record<Place['filter'], PeersLocaleKey>

/**
 * Keep the threads that fit the filter and the search.
 * @param t - translator; names and "You" are searched as they are shown.
 * @param threads - all threads, or undefined while they are not known.
 * @param place - filter and search text.
 * @returns the threads to show, in the given order.
 */
export function matchingThreads(t: Translate, threads: readonly ThreadView[] | undefined, { filter, query }: Pick<Place, 'filter' | 'query'>) {
  const wanted = query.trim().toLowerCase()
  return threads?.filter(({ state, title, last, files, participants }) =>
    (filter === 'all' || filter === state)
    && (wanted === '' || [title, last.text, ...files.map(({ path }) => path), ...participants.map(author => nameOf(t, author))]
      .some(text => text.toLowerCase().includes(wanted))))
}

const ThreadCard = memo(function ThreadCard({ thread, current, onOpen }: {
  readonly thread: ThreadView
  readonly current: boolean
  readonly onOpen: (id: string) => void
}) {
  const { t, now } = useUi()
  return (
    <button
      type="button"
      className={thread.unread > 0 ? 'dsh-session-peers-card dsh-session-peers-card-unread' : 'dsh-session-peers-card'}
      aria-current={current}
      onClick={() => { onOpen(thread.id) }}
    >
      <span className="dsh-session-peers-card-head">
        <strong>{thread.title}</strong>
        <time dateTime={new Date(thread.lastActivity).toISOString()}>{since(t, thread.lastActivity, now)}</time>
      </span>
      <span className="dsh-session-peers-card-text">{extractMarkdownPlainText(thread.last.text)}</span>
      <span className="dsh-session-peers-card-foot">
        <Avatars authors={thread.participants} />
        {counted(t, thread.posts, 'postsOne', 'postsMany')}
        <span className="dsh-session-peers-card-end">
          {thread.awaitingHuman > 0 ? <span className="dsh-session-peers-tag" data-tone="warn">{t('waitingForYou')}</span> : null}
          {thread.state === 'resolved' ? <span className="dsh-session-peers-tag">{t('resolved')}</span> : null}
          {thread.unread > 0 ? <span className="dsh-session-peers-unread" role="img" aria-label={t('unread')} title={t('unread')} /> : null}
        </span>
      </span>
    </button>
  )
})

/**
 * Render the list.
 * @param props.threads - threads that fit {@link matchingThreads}, undefined while they are not known.
 * @param props.failure - why they could not be read.
 * @param props.place - filter, search text and the open thread.
 * @param props.current - id of the card to mark as current.
 * @param props.emptyKey - text for an empty list without a search.
 * @param props.onFilter - called with another filter.
 * @param props.onOpen - called with the id of a card. Pass a stable function.
 * @param props.onNew - called by the button for a new thread.
 * @param props.onRetry - reads again after a failure.
 * @returns the list.
 */
export function ThreadList({ threads, failure, place, current, emptyKey, onFilter, onOpen, onNew, onRetry }: {
  readonly threads: readonly ThreadView[] | undefined
  readonly failure: Failure | undefined
  readonly place: Pick<Place, 'filter' | 'query'>
  readonly current: string | undefined
  readonly emptyKey?: PeersLocaleKey
  readonly onFilter: (filter: Place['filter']) => void
  readonly onOpen: (id: string) => void
  readonly onNew: () => void
  readonly onRetry: () => void
}) {
  const { t } = useUi()
  const id = useId()
  const query = place.query.trim()
  return (
    <>
      <div className="dsh-session-peers-bar">
        <SegmentedControl
          id={id}
          className="dsh-session-peers-segments"
          label={t('threadsToShow')}
          value={place.filter}
          options={[
            { value: 'open', label: t('open') }, { value: 'resolved', label: t('resolved') }, { value: 'all', label: t('all') },
          ]}
          onChange={onFilter}
        />
        <Button className="dsh-session-peers-btn" variant="outline" icon={<IconPlusOutlineRegular size={14} />} onClick={onNew}>{t('newThread')}</Button>
      </div>
      <div id={`${id}-${place.filter}-panel`} role="tabpanel" aria-labelledby={`${id}-${place.filter}`}>
        {threads === undefined ? <Pending failure={failure} onRetry={onRetry} /> : null}
        {threads?.length === 0
          ? <Empty text={query === '' ? t(emptyKey ?? EMPTY_KEY[place.filter]) : t('noMatch', { query })} />
          : null}
        {threads?.map(thread => <ThreadCard key={thread.id} thread={thread} current={thread.id === current} onOpen={onOpen} />)}
      </div>
    </>
  )
}
