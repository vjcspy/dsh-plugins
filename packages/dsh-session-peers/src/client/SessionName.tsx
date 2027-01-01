/**
 * The name of a Session, as a chip in a row and as a word in a sentence. It is a link only while a click
 * can open the Session.
 *
 * @module dsh-session-peers/client/SessionName
 */

import { useState, useSyncExternalStore } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Author, DeliveryState, SessionLabel } from '../types.ts'
import { Avatar } from './Avatar.tsx'
import type { PeersLocaleKey } from './locales.ts'
import type { SessionState } from './session-links.ts'
import { asAuthor, nameOf, useUi } from './ui.tsx'

/** Chips of a row before the rest becomes a number. One more is shown instead of "+1 more". */
const MAX_CHIPS = 3

/** A message that arrived needs no mark. */
const STATE_TAG = {
  waiting_for_step: 'tagNextStep',
  waits_for_run: 'tagWaitsForRun',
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

const GONE_TAG = {
  archived: { text: 'archived', hint: 'archivedHint' },
  missing: { text: 'unavailable', hint: 'unavailableHint' },
} as const satisfies Partial<Record<SessionState, { text: PeersLocaleKey; hint: PeersLocaleKey }>>

/** One Session in a row, and what happened to the message there. */
interface Stop {
  readonly session: SessionLabel
  readonly state?: DeliveryState
}

/**
 * @param id - Session id.
 * @returns whether a click can open it.
 */
export function useSessionState(id: string): SessionState {
  const { links } = useUi()
  return useSyncExternalStore(links.subscribe, () => links.stateOf(id))
}

/**
 * @param ui - agents and links of the surface.
 * @param session - a Session as a message names it: with the title of that time, or only with its id.
 * @returns the best title there is, `null` when nobody knows one.
 */
export const knownTitle = ({ agents, links }: Pick<ReturnType<typeof useUi>, 'agents' | 'links'>, { id, title }: SessionLabel): string | null =>
  agents.get(id)?.title ?? title ?? links.titleOf(id) ?? null

/**
 * @param who - an agent or the Human.
 * @returns the same with the title of {@link knownTitle}.
 */
export function useKnown(who: Author): Author {
  const ui = useUi()
  const title = useSyncExternalStore(ui.links.subscribe, () => who.kind === 'human' ? null : knownTitle(ui, who))
  return who.kind === 'human' ? who : { ...who, title }
}

/**
 * Render the mark of a message that did not arrive, or not yet.
 * @param props.state - state of the delivery.
 * @returns the tag, or nothing for a message that arrived.
 */
export function StateTag({ state }: { readonly state: DeliveryState }) {
  const { t } = useUi()
  const key = STATE_TAG[state]
  return key === undefined ? null : <span className="dsh-session-peers-tag" data-tone="warn">{t(key)}</span>
}

/** Why a Session cannot be opened; nothing for one that can be opened or is not known yet. */
function GoneTag({ id }: { readonly id: string }) {
  const { t } = useUi()
  const state = useSessionState(id)
  if (state !== 'archived' && state !== 'missing') return null
  const { text, hint } = GONE_TAG[state]
  return <span className="dsh-session-peers-tag" title={t(hint)}>{t(text)}</span>
}

function AgentChip({ session, state }: Stop) {
  const { t, links } = useUi()
  const known = useKnown(asAuthor(session))
  const link = useSessionState(session.id)
  const name = nameOf(t, known)
  const content = <><Avatar who={known} size={18} /><span>{name}</span></>
  return (
    <span className="dsh-session-peers-stop">
      {link === 'open'
        ? (
          <button
            type="button"
            className="dsh-session-peers-session"
            aria-label={t('openNamed', { name })}
            title={t('openNamedHint', { name })}
            onClick={() => { links.open(session.id) }}
          >{content}</button>
        )
        : <span className="dsh-session-peers-session" data-kind={link === 'unknown' ? 'unknown' : 'gone'} title={name}>{content}</span>}
      <GoneTag id={session.id} />
      {state === undefined ? null : <StateTag state={state} />}
    </span>
  )
}

/**
 * Render who wrote a message as a chip.
 * @param props.who - an agent or the Human, who has no link.
 * @returns the chip.
 */
export function AuthorChip({ who }: { readonly who: Author }) {
  const { t } = useUi()
  if (who.kind === 'agent') return <AgentChip session={who} />
  return (
    <span className="dsh-session-peers-stop">
      <span className="dsh-session-peers-session" data-kind="human"><Avatar who={who} size={18} /><span>{t('you')}</span></span>
    </span>
  )
}

/**
 * Render the Sessions of a row, some behind a button when there are many. A Session that the message did not reach, or
 * not yet, is never behind it.
 * @param props.lead - word before the first one; a line never breaks between them.
 * @param props.stops - the Sessions, at least one.
 * @returns the chips.
 */
export function SessionNames({ lead, stops }: { readonly lead?: ReactNode; readonly stops: readonly Stop[] }) {
  const { t } = useUi()
  const [all, setAll] = useState(false)
  const isMarked = ({ state }: Stop): boolean => state !== undefined && STATE_TAG[state] !== undefined
  const marked = stops.filter(isMarked)
  const limit = Math.max(MAX_CHIPS, marked.length)
  const hidden = stops.length <= limit + 1 ? 0 : stops.length - limit
  const sorted = hidden === 0 ? stops : [...marked, ...stops.filter(stop => !isMarked(stop))]
  const shown = all || hidden === 0 ? sorted : sorted.slice(0, limit)
  const chips = shown.map(stop => <AgentChip key={stop.session.id} {...stop} />)
  return (
    <>
      {lead === undefined ? chips[0] : <span className="dsh-session-peers-lead"><span>{lead}</span>{chips[0]}</span>}
      {chips.slice(1)}
      {hidden === 0
        ? null
        : (
          <button
            type="button"
            className="dsh-session-peers-others"
            aria-label={all ? undefined : t('moreSessionsLabel', { count: hidden })}
            aria-expanded={all}
            onClick={() => { setAll(!all) }}
          >{all ? t('showLess') : t('moreSessions', { count: hidden })}</button>
        )}
    </>
  )
}

/**
 * Render the name of a Session inside a sentence.
 * @param props.session - the Session.
 * @returns the name.
 */
export function SessionLink({ session }: { readonly session: SessionLabel }) {
  const { t, links } = useUi()
  const name = nameOf(t, useKnown(asAuthor(session)))
  const state = useSessionState(session.id)
  if (state !== 'open') return name
  return (
    <button
      type="button"
      className="dsh-session-peers-name"
      aria-label={t('openNamed', { name })}
      title={t('openNamedHint', { name })}
      onClick={() => { links.open(session.id) }}
    >{name}</button>
  )
}

/**
 * Render who wrote a message, in front of it.
 * @param props.who - an agent or the Human, who has no link.
 * @returns the name, and why its Session cannot be opened.
 */
export function AuthorName({ who }: { readonly who: Author }) {
  const { t } = useUi()
  if (who.kind === 'human') return <b>{t('you')}</b>
  return <><b><SessionLink session={who} /></b><GoneTag id={who.id} /></>
}

/**
 * Render how many Sessions have a post or will get it, and their names on request.
 * @param props.ids - the Sessions; nothing is shown without one.
 * @param props.text - the number in words.
 * @param props.hint - tooltip of the button.
 * @param props.note - stands above the names, and says the same for keyboard and touch.
 * @param props.Icon - glyph before the text.
 * @returns the button, and the names below it.
 */
export function Count({ ids, text, hint, note, Icon }: {
  readonly ids: readonly string[]
  readonly text: string
  readonly hint?: string
  readonly note?: string
  readonly Icon?: ComponentType<IconProps>
}) {
  const [isOpen, setIsOpen] = useState(false)
  if (ids.length === 0) return null
  return (
    <>
      <button type="button" className="dsh-session-peers-reach-toggle" title={hint} aria-expanded={isOpen} onClick={() => { setIsOpen(!isOpen) }}>
        {Icon === undefined ? null : <Icon size={13} />}{text}<IconChevronDownOutlineRegular size={13} />
      </button>
      {isOpen
        ? (
          <div className="dsh-session-peers-reach-names">
            {note === undefined ? null : <p className="dsh-session-peers-reach-note">{note}</p>}
            {ids.map(id => <AgentChip key={id} session={{ id, title: null }} />)}
          </div>
        )
        : null}
    </>
  )
}
