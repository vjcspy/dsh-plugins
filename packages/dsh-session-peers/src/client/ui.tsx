/**
 * What every view needs: the translator, the clock, the known agents, the links to Sessions, and the few
 * texts and frames that more than one view shows.
 *
 * @module dsh-session-peers/client/ui
 */

import { createContext, memo, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, FailureNotice, MarkdownText, relativeTime } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MarkdownLabels, RelativeTimeUnit } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { AgentView, Author, SessionLabel } from '../types.ts'
import type { Failure } from './api.ts'
import { isGone } from './threads-store.ts'
import type { LOCALE_NAMESPACE, PeersLocaleKey } from './locales.ts'
import { SessionLinks } from './session-links.ts'

/** Translator of this plugin's namespace. */
export type Translate = PropsLocale<typeof LOCALE_NAMESPACE>['t']

/** How often relative times move on. */
const CLOCK_MS = 20_000

interface Ui {
  readonly t: Translate
  readonly now: number
  /** By Session id. An agent that is missing here cannot be addressed. */
  readonly agents: ReadonlyMap<string, AgentView>
  readonly links: SessionLinks
}

const UiContext = createContext<Ui | undefined>(undefined)

const NO_AGENTS: readonly AgentView[] = []
const NO_LINKS = new SessionLinks()

/**
 * Supply the context of one surface.
 * @param props.t - the translator the renderer bound.
 * @param props.agents - agents of the board, if it is known.
 * @param props.links - opens Sessions; a surface without links does not need it.
 * @param props.children - the surface.
 * @returns the surface.
 */
export function UiProvider({ t, agents = NO_AGENTS, links = NO_LINKS, children }: {
  readonly t: Translate
  readonly agents?: readonly AgentView[] | undefined
  readonly links?: SessionLinks
  readonly children: ReactNode
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()) }, CLOCK_MS)
    return () => { clearInterval(timer) }
  }, [])
  const value = useMemo((): Ui => ({
    t,
    now,
    agents: new Map(agents.map(agent => [agent.id, agent])),
    links,
  }), [t, now, agents, links])
  return <UiContext value={value}>{children}</UiContext>
}

/**
 * Supply the context of one card in the chat. It has no clock: a chat can hold many cards, and none shows a relative time.
 * @param props.t - the translator the renderer bound.
 * @param props.links - opens Sessions.
 * @param props.children - the card.
 * @returns the card.
 */
export function CardProvider({ t, links, children }: {
  readonly t: Translate
  readonly links: SessionLinks
  readonly children: ReactNode
}) {
  const value = useMemo((): Ui => ({ t, now: Date.now(), agents: new Map(), links }), [t, links])
  return <UiContext value={value}>{children}</UiContext>
}

/** @returns the context of the surface. */
export function useUi(): Ui {
  const ui = useContext(UiContext)
  if (ui === undefined) throw new Error('dsh-session-peers: a view was rendered outside UiProvider')
  return ui
}

/**
 * Keep many rows from rendering with every board: it always brings new agents, and a message needs only their titles.
 * @param props.children - rows that show no activity and no relative time.
 * @returns the rows.
 */
export function TitlesOnly({ children }: { readonly children: ReactNode }) {
  const ui = useUi()
  const { t, links } = ui
  const titles = JSON.stringify([...ui.agents.values()].map(({ id, title }) => [id, title]).sort())
  return <UiContext value={useMemo(() => ui, [t, links, titles])}>{children}</UiContext>
}

/** A private-use character: no translated text has it. */
const SLOT = '\uE000'

/**
 * Render a translated text with nodes at the place of one placeholder. The nodes never become a part of the
 * text, so that no name can be read as a placeholder.
 * @param props.id - key of the text.
 * @param props.slot - name of the placeholder.
 * @param props.params - the other placeholders; in every language they stand after the slot.
 * @param props.children - what stands there.
 * @returns the text around the nodes.
 */
export function Sentence({ id, slot, params, children }: {
  readonly id: PeersLocaleKey
  readonly slot: string
  readonly params?: Readonly<Record<string, string>>
  readonly children: ReactNode
}) {
  const { t } = useUi()
  const text = t(id, { ...params, [slot]: SLOT })
  const at = text.indexOf(SLOT)
  return <>{text.slice(0, at)}{children}{text.slice(at + 1)}</>
}

const LABELS = new WeakMap<Translate, MarkdownLabels>()

/** `MarkdownText` renders again for a new labels object, so there is one per translator. */
function markdownLabels(t: Translate): MarkdownLabels {
  const known = LABELS.get(t)
  if (known !== undefined) return known
  const labels: MarkdownLabels = {
    code: {
      copyLabel: t('codeCopy'),
      copiedLabel: t('codeCopied'),
      toolbarLabels: { codeLabel: t('codeTitle'), wrapLabel: t('codeWrap'), unwrapLabel: t('codeUnwrap') },
    },
    footnotes: t('footnotes'),
  }
  LABELS.set(t, labels)
  return labels
}

/**
 * Render a text that an agent, the Human or a tool outside DSH wrote. `MarkdownText` shows raw HTML as text, but it
 * loads every absolute image address by itself. U+2060 (word joiner) between `!` and `[` turns an image into a
 * plain link, so that reading a message never causes a request to an address in it.
 * @param props.t - translator.
 * @param props.text - untrusted Markdown.
 * @returns the rendered text.
 */
export const MessageText = memo(function MessageText({ t, text }: { readonly t: Translate; readonly text: string }) {
  return (
    <div className="dsh-session-peers-text">
      <MarkdownText text={text.replaceAll('![', '!\u2060[')} labels={markdownLabels(t)} variant="compact" />
    </div>
  )
})

/**
 * Render {@link MessageText} inside a surface of this plugin.
 * @param props.text - untrusted Markdown.
 * @returns the rendered text.
 */
export function PeerText({ text }: { readonly text: string }) {
  const { t } = useUi()
  return <MessageText t={t} text={text} />
}

/**
 * @param t - translator.
 * @param session - a Session.
 * @returns its title.
 */
export const titleOf = (t: Translate, { title }: SessionLabel): string => title ?? t('untitled')

/**
 * @param t - translator.
 * @param author - who wrote something.
 * @returns the name to show.
 */
export const nameOf = (t: Translate, author: Author): string => author.kind === 'human' ? t('you') : titleOf(t, author)

/**
 * @param session - a Session.
 * @returns the Session in the role of an author, as the avatar takes it.
 */
export const asAuthor = ({ id, title }: SessionLabel): Author => ({ kind: 'agent', id, title })

/**
 * @param t - translator.
 * @param count - how many.
 * @param one - key of the text for exactly one.
 * @param many - key of the text for every other number.
 * @returns the text.
 */
export const counted = (t: Translate, count: number, one: PeersLocaleKey, many: PeersLocaleKey): string =>
  count === 1 ? t(one) : t(many, { count })

const UNIT_KEY = {
  now: 'timeShort', minutes: 'timeMinutes', hours: 'timeHours', days: 'timeDays', months: 'timeMonths', years: 'timeYears',
} as const satisfies Record<RelativeTimeUnit, PeersLocaleKey>

/**
 * @param t - translator.
 * @param from - start, in milliseconds since 1970.
 * @param to - end.
 * @returns the length of the time between, in one unit.
 */
export function duration(t: Translate, from: number, to: number): string {
  const { unit, n } = relativeTime(from, to)
  return t(UNIT_KEY[unit], { n })
}

/**
 * @param t - translator.
 * @param at - a past moment.
 * @param now - the current one.
 * @returns how long ago it was, without the word for it.
 */
export const since = (t: Translate, at: number, now: number): string => now - at < 60_000 ? t('timeNow') : duration(t, at, now)

/**
 * @param t - translator.
 * @param at - a past moment.
 * @param now - the current one.
 * @returns how long ago it was.
 */
export const ago = (t: Translate, at: number, now: number): string =>
  now - at < 60_000 ? t('timeNow') : t('timeAgo', { time: duration(t, at, now) })

/**
 * @param path - path or label of a file.
 * @returns its last part.
 */
export const baseName = (path: string): string => path.split('/').at(-1) ?? path

/**
 * @param at - a moment.
 * @param now - the current one.
 * @returns the time of day, with the date when it is another day, and with the year when it is another one.
 */
export function clock(at: number, now: number): string {
  const [day, today] = [new Date(at), new Date(now)]
  return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...day.toDateString() === today.toDateString() ? {} : { day: 'numeric', month: 'short' },
    ...day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' },
  }).format(at)
}

/**
 * @param t - translator.
 * @param agent - an agent.
 * @param now - the current moment.
 * @returns what it does now.
 */
export function activityText(t: Translate, { activity, step, lastActivity }: AgentView, now: number): string {
  switch (activity) {
    case 'running': return step === null ? t('running') : t('runningStep', { step })
    case 'waiting_for_human': return t('waitingForAnswer')
    case 'idle': return lastActivity === null ? t('idle') : t('idleFor', { time: duration(t, lastActivity, now) })
    case 'stopped_by_human': return t('stoppedByYou')
    case 'not_loaded': return t('notLoaded')
  }
}

/**
 * The state of a list or view that has nothing to show yet.
 * @param props.failure - why the read failed; without one it is still loading.
 * @param props.onRetry - reads again at once.
 * @returns the placeholder.
 */
export function Pending({ failure, onRetry }: { readonly failure: Failure | undefined; readonly onRetry: () => void }) {
  const { t } = useUi()
  if (failure === undefined) {
    return (
      <div className="dsh-session-peers-skeleton" role="status" aria-label={t('loadingData')}>
        {[0, 1, 2].map(row => <div key={row} aria-hidden="true"><i /><i /><i /></div>)}
      </div>
    )
  }
  if (isGone(failure)) return <Empty text={t(failure.code === 'THREAD_NOT_FOUND' ? 'threadGone' : 'agentGone')} />
  return (
    <FailureNotice
      className="dsh-session-peers-failure"
      message={failure.code === 'THREADS_UNAVAILABLE' ? t('storageDown') : t('readFailed', { message: failure.message })}
      retryLabel={t('retry')}
      onRetry={onRetry}
    />
  )
}

/**
 * The state of a list or view without content.
 * @param props.icon - glyph above the text.
 * @param props.text - what is missing, and what would fill it.
 * @param props.action - label and callback of the one thing the Human can do about it.
 * @returns the placeholder.
 */
export function Empty({ icon, text, action }: {
  readonly icon?: ReactNode
  readonly text: string
  readonly action?: { readonly label: string; readonly run: () => void }
}) {
  return (
    <div className="dsh-session-peers-empty">
      {icon}
      <p>{text}</p>
      {action === undefined ? null : <Button className="dsh-session-peers-btn" variant="outline" onClick={action.run}>{action.label}</Button>}
    </div>
  )
}
