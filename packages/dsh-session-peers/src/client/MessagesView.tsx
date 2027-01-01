/**
 * The log: every message of all agents and of the Human, newest first, by days.
 *
 * @module dsh-session-peers/client/MessagesView
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MessageEntry } from '../types.ts'
import { LogRow } from './MessageRow.tsx'
import { knownTitle } from './SessionName.tsx'
import { useThreads } from './threads-store.ts'
import type { Place, RowPosition, ThreadsStore } from './threads-store.ts'
import { Empty, Pending, titleOf, TitlesOnly, useUi } from './ui.tsx'
import type { Translate } from './ui.tsx'

/** Messages that fit the filter and the search. Names are searched as they are shown. */
function matching(entries: readonly MessageEntry[], { kind, query }: Pick<Place, 'kind' | 'query'>, { t, agents, links }: ReturnType<typeof useUi>) {
  const wanted = query.trim().toLowerCase()
  const name = (id: string, title: string | null): string => titleOf(t, { id, title: knownTitle({ agents, links }, { id, title }) })
  return entries.filter(({ author, text, thread, deliveries, reached, audience }) =>
    (kind === 'all' || (kind === 'direct') === (thread === null))
    && (wanted === '' || [
      text, thread?.title ?? '', audience === 'human' || author.kind === 'human' ? t('you') : '',
      ...author.kind === 'external' ? [author.name] : [],
      ...[...author.kind === 'agent' ? [author] : [], ...deliveries.map(({ session }) => session)].map(({ id, title }) => name(id, title)),
      ...reached.map(id => name(id, null)),
    ].some(part => part.toLowerCase().includes(wanted))))
}

/** The days of the browser's time zone, each with its messages. */
function byDay(entries: readonly MessageEntry[]) {
  const days: { readonly day: string; readonly entries: MessageEntry[] }[] = []
  for (const entry of entries) {
    const day = new Date(entry.time).toDateString()
    const last = days.at(-1)
    if (last?.day === day) last.entries.push(entry)
    else days.push({ day, entries: [entry] })
  }
  return days
}

function dayText(t: Translate, day: string, now: number): string {
  const today = new Date(now)
  if (day === today.toDateString()) return t('today')
  const isThisYear = new Date(day).getFullYear() === today.getFullYear()
  today.setDate(today.getDate() - 1)
  if (day === today.toDateString()) return t('yesterday')
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    weekday: 'long', day: 'numeric', month: 'long', ...isThisYear ? {} : { year: 'numeric' },
  }).format(new Date(day))
}

/**
 * Keep the text under the eyes of the Human in place while messages come and go above and below it. The position is the
 * one of the rows and not of the scroll bar, so it also survives a visit of another page.
 * @param store - keeps the positions.
 * @param list - which list it is; each has a position of its own, and a new one starts at its top.
 * @returns refs for the element that scrolls and for its content.
 */
function useKeptRows(store: ThreadsStore, list: string) {
  const scroller = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)

  const keep = useCallback((): void => {
    const pane = scroller.current
    if (pane !== null) store.logRows.set(list, pane.scrollTop === 0 ? [] : rowsOf(pane))
  }, [store, list])

  const hold = useCallback((): void => {
    const pane = scroller.current
    if (pane === null) return
    const before = store.logRows.get(list) ?? []
    const first = before.findIndex((_row, at) => (before[at + 1]?.top ?? Infinity) > 0)
    if (first === -1) pane.scrollTop = 0
    else {
      const after = new Map(rowsOf(pane).map(({ id, top }) => [id, top]))
      const isLeft = (row: RowPosition | undefined): boolean => after.has(row?.id)
      const near = before.slice(first).find(isLeft) ?? before.slice(0, first).findLast(isLeft)
      // Without a known row there are only newer ones; the oldest of them is the nearest.
      if (near === undefined) pane.scrollTop = pane.scrollHeight
      else pane.scrollTop += (after.get(near.id) ?? near.top) - near.top
    }
    keep()
  }, [store, list, keep])

  useLayoutEffect(hold)
  useLayoutEffect(() => {
    const pane = scroller.current
    if (pane === null || content.current === null) return
    // "Show all" appears below a text only after its height was measured.
    const observer = new ResizeObserver(hold)
    observer.observe(content.current)
    pane.addEventListener('scroll', keep, { passive: true })
    return () => {
      observer.disconnect()
      pane.removeEventListener('scroll', keep)
    }
  }, [keep, hold])
  return { scroller, content }
}

function rowsOf(pane: HTMLElement): RowPosition[] {
  const { top } = pane.getBoundingClientRect()
  return [...pane.querySelectorAll<HTMLElement>('[data-message]')].map(row => ({ id: row.dataset['message'], top: row.getBoundingClientRect().top - top }))
}

/**
 * Render the log.
 * @param props.store - the store of the plugin.
 * @param props.place - filter and search text.
 * @param props.onKind - called with another filter.
 * @param props.onOpenThread - called with the thread of a post. Pass a stable function.
 * @returns the view.
 */
export function MessagesView({ store, place, onKind, onOpenThread }: {
  readonly store: ThreadsStore
  readonly place: Pick<Place, 'kind' | 'query'>
  readonly onKind: (kind: Place['kind']) => void
  readonly onOpenThread: (id: string) => void
}) {
  const ui = useUi()
  const { t, now } = ui
  const { kind } = place
  const query = place.query.trim()
  const segments = useId()
  const loaded = useThreads(store, state => state.messages)
  const { scroller, content } = useKeptRows(store, `${kind} ${query}`)
  const [loading, setLoading] = useState(false)
  useEffect(() => store.showMessages(), [store])
  const data = loaded?.data
  const entries = data === undefined ? undefined : matching(data.entries, place, ui)
  const hasOlder = data !== undefined && (data.older !== null || data.cut)

  const loadOlder = async (): Promise<void> => {
    setLoading(true)
    await store.loadOlderMessages()
    setLoading(false)
  }

  return (
    <section ref={scroller} className="dsh-session-peers-pane" data-log>
      <div className="dsh-session-peers-bar dsh-session-peers-log-head">
        <div>
          <h2>{t('allMessages')}</h2>
          <p>{t('logIntro')}</p>
        </div>
        <SegmentedControl
          id={segments}
          className="dsh-session-peers-segments"
          label={t('messagesToShow')}
          value={kind}
          options={[{ value: 'all', label: t('all') }, { value: 'threads', label: t('kindThreads') }, { value: 'direct', label: t('kindDirect') }]}
          onChange={onKind}
        />
      </div>
      <div ref={content} id={`${segments}-${kind}-panel`} role="tabpanel" aria-labelledby={`${segments}-${kind}`}>
        {entries === undefined ? <Pending failure={loaded?.failure} onRetry={() => { void store.refresh() }} /> : null}
        {entries?.length === 0
          ? <Empty text={query === '' ? t(data?.entries.length === 0 ? 'noLog' : 'noKind') : t(hasOlder ? 'noLoadedMatch' : 'noMatch', { query })} />
          : null}
        <TitlesOnly>
          {byDay(entries ?? []).map(({ day, entries }) => (
            <section key={day}>
              <h3 className="dsh-session-peers-day">{dayText(t, day, now)}</h3>
              {entries.map(entry => <LogRow key={entry.id} entry={entry} onOpenThread={onOpenThread} />)}
            </section>
          ))}
        </TitlesOnly>
        {data === undefined || data.older === null
          ? null
          : (
            <Button className="dsh-session-peers-btn dsh-session-peers-log-older" variant="outline" disabled={loading} onClick={() => { void loadOlder() }}>
              {t(loading ? 'loadingData' : 'olderMessages')}
            </Button>
          )}
        {data?.cut === true ? <p className="dsh-session-peers-note">{t('newestOnly')}</p> : null}
      </div>
    </section>
  )
}
