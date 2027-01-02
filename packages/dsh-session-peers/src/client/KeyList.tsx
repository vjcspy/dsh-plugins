/**
 * The keys for tools outside DSH as a list: in the tab those of its Session, on the page those of all Sessions.
 *
 * @module dsh-session-peers/client/KeyList
 */

import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { Button, IconPlusOutlineRegular, SegmentedControl, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DeliveryState, KeyView } from '../types.ts'
import { Outside, VIA } from './External.tsx'
import { KeyIcon, ToIcon } from './icons.tsx'
import { isWaiting, useKeys } from './keys-store.ts'
import type { KeysStore } from './keys-store.ts'
import type { PeersLocaleKey } from './locales.ts'
import { knownTitle, SessionNames, useSessionState } from './SessionName.tsx'
import type { Place } from './threads-store.ts'
import { clock, counted, duration, Empty, Pending, titleOf, useUi } from './ui.tsx'

/** Where the newest message of a key is. `in_log` is not here: the key then leads to the message. */
const ARRIVED = {
  waits_for_run: { text: 'arrivedWaits', tone: 'open' },
  waiting_for_step: { text: 'arrivedWaits', tone: 'open' },
  sending: { text: 'arrivedWaits', tone: 'open' },
  queued: { text: 'arrivedWaits', tone: 'open' },
  awaiting_human: { text: 'arrivedAsks', tone: 'warn' },
  rejected: { text: 'arrivedRejected', tone: undefined },
  expired: { text: 'arrivedExpired', tone: undefined },
  failed: { text: 'arrivedFailed', tone: 'warn' },
  not_sent: { text: 'arrivedFailed', tone: 'warn' },
  unknown: { text: 'arrivedUnknown', tone: 'warn' },
} as const satisfies Record<Exclude<DeliveryState, 'in_log'>, { text: PeersLocaleKey; tone: 'open' | 'warn' | undefined }>

/** What the lists need from the plugin. */
export interface KeyListDeps {
  readonly keys: KeysStore
  /** Shows the message of a key in the chat of its Session. */
  readonly showMessage: (key: KeyView) => void
}

function State({ of: key, showMessage }: { readonly of: KeyView; readonly showMessage: KeyListDeps['showMessage'] }) {
  const { t, now } = useUi()
  const canOpen = useSessionState(key.session.id) === 'open'
  const { state, reusable, messages, waiting, message, expiresAt, endedAt } = key
  const at = endedAt === null ? '' : clock(endedAt, now)
  const tag = (text: string, tone?: 'open' | 'warn'): ReactNode => <span className="dsh-session-peers-tag" data-tone={tone}>{text}</span>
  const arrived = (where: DeliveryState, text: string): ReactNode => {
    if (where !== 'in_log') return tag(t(ARRIVED[where].text), ARRIVED[where].tone)
    return canOpen
      ? (
        <button
          type="button"
          className="dsh-session-peers-used"
          aria-label={t('showMessageLabel', { text })}
          title={t('keyUsedHint')}
          onClick={() => { showMessage(key) }}
        >{text}<ToIcon size={12} /></button>
      )
      : tag(text)
  }
  const ended = tag(t(state === 'revoked' ? 'keyRevoked' : 'keyExpired', { time: at }))
  const left = { time: duration(t, now, expiresAt) }
  if (!reusable) {
    if (state === 'open') return tag(t('keyOpen', left), 'open')
    return state === 'used' && message !== null ? arrived(message.state, t('keyUsed', { time: at })) : ended
  }
  return (
    <>
      {state === 'open' ? tag(t('keyOpenMany', left), 'open') : ended}
      <span>{counted(t, messages, 'messagesOne', 'messagesMany')}{waiting === 0 ? '' : t('messagesWaiting', { count: waiting })}</span>
      {message === null ? null : arrived(message.state, t('lastMessage', { time: clock(message.receivedAt, now) }))}
    </>
  )
}

function KeyRow({ of: key, deps: { keys, showMessage }, withSession = false, onEnd }: {
  readonly of: KeyView
  readonly deps: KeyListDeps
  readonly withSession?: boolean
  /** Called when the key can no longer be revoked, and with it the button that had the focus is gone. */
  readonly onEnd: (key: KeyView, isRevoked: boolean) => void
}) {
  const { t } = useUi()
  const { id, name, state, reusable, reach, createdBy, session } = key
  const revoke = useRef<HTMLButtonElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const [asks, setAsks] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  useEffect(() => { if (asks) keep.current?.focus() }, [asks])
  const { Icon, name: reachName } = VIA[reach]
  const isOpen = state === 'open'

  const keepIt = (): void => {
    setAsks(false)
    setError(undefined)
    // The button comes back with the next render.
    requestAnimationFrame(() => { revoke.current?.focus() })
  }
  const revokeIt = async (): Promise<void> => {
    setBusy(true)
    const result = await keys.revoke(id)
    setBusy(false)
    if (!result.ok && result.data === undefined) {
      setError(t('failed', { message: result.failure.message }))
      return
    }
    setAsks(false)
    onEnd(key, result.ok)
  }

  return (
    <article className="dsh-session-peers-key" data-state={state} aria-label={name}>
      <Outside size={28} Icon={KeyIcon} />
      <div className="dsh-session-peers-key-line">
        <b>{name}</b>
        {withSession ? <SessionNames lead={<span role="img" aria-label={t('keyFor')}><ToIcon size={14} /></span>} stops={[{ session }]} /> : null}
      </div>
      <div className="dsh-session-peers-key-facts">
        <State of={key} showMessage={showMessage} />
        <span className="dsh-session-peers-key-maker">
          <span>{t(createdBy === 'human' ? 'keyByYou' : 'keyByAgent')}</span>
          <span><Icon size={13} />{t(reachName)}</span>
        </span>
      </div>
      {isOpen && !asks
        ? <Button ref={revoke} className="dsh-session-peers-btn dsh-session-peers-key-btn" variant="outline" aria-label={t('revokeNamed', { name })} onClick={() => { setAsks(true) }}>{t('revoke')}</Button>
        : null}
      {isOpen && asks
        ? (
          <div
            className="dsh-session-peers-ask"
            role="group"
            aria-label={t('revokeNamed', { name })}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              keepIt()
            }}
          >
            <p>{t(reusable ? 'revokeAskMany' : 'revokeAsk')}</p>
            <span>
              <Button ref={keep} className="dsh-session-peers-btn dsh-session-peers-key-btn" variant="outline" onClick={keepIt}>{t('keep')}</Button>
              <Button className="dsh-session-peers-btn dsh-session-peers-key-btn" variant="primary" disabled={busy} onClick={() => { void revokeIt() }}>{t('revoke')}</Button>
            </span>
            {error === undefined ? null : <p className="dsh-session-peers-error" role="alert">{error}</p>}
          </div>
        )
        : null}
    </article>
  )
}

/**
 * @param next - gets the focus when a key has ended.
 * @returns what says that a key is revoked, and the function that a row calls.
 */
function useEnd(next: RefObject<HTMLElement | null>) {
  const { t } = useUi()
  const [revoked, setRevoked] = useState<KeyView | undefined>(undefined)
  return [
    revoked === undefined ? null : <Toast key={revoked.id} tone="success" text={t('keyIsRevoked', { name: revoked.name })} onDone={() => { setRevoked(undefined) }} />,
    (key: KeyView, isRevoked: boolean): void => {
      if (isRevoked) setRevoked(key)
      next.current?.focus()
    },
  ] as const
}

/**
 * Render the keys of one Session, with the button that makes one.
 * @param props.deps - store and actions of the plugin.
 * @param props.session - id of the Session.
 * @param props.takesKey - whether a key can be made for it.
 * @param props.isVisible - false while the tab is not on screen.
 * @returns the section of the tab.
 */
export function KeySection({ deps, session, takesKey, isVisible }: {
  readonly deps: KeyListDeps
  readonly session: string
  readonly takesKey: boolean
  readonly isVisible: boolean
}) {
  const { t } = useUi()
  const { data, failure } = useKeys(deps.keys, isVisible)
  const button = useRef<HTMLButtonElement>(null)
  const [toast, end] = useEnd(button)
  const own = data?.keys.filter(key => key.session.id === session) ?? []
  const make = (
    <Button
      ref={button}
      className="dsh-session-peers-btn dsh-session-peers-key-btn"
      variant="outline"
      icon={<IconPlusOutlineRegular size={14} />}
      disabled={!takesKey}
      onClick={() => { deps.keys.open(session) }}
    >{t('newKey')}</Button>
  )
  return (
    <section className="dsh-session-peers-keys" aria-label={t('keysForTools')}>
      <header><h2>{t('keysForTools')}</h2>{own.length === 0 ? null : make}</header>
      {own.map(key => <KeyRow key={key.id} of={key} deps={deps} onEnd={end} />)}
      {toast}
      {own.length > 0 ? null
        : data === undefined && takesKey
          ? <Pending failure={failure} onRetry={() => { void deps.keys.read() }} />
          : <div className="dsh-session-peers-empty"><p>{t(takesKey ? 'noSessionKeys' : 'keyNeedsMessage')}</p>{make}</div>}
    </section>
  )
}

/**
 * Render the keys of all Sessions.
 * @param props.deps - store and actions of the plugin.
 * @param props.place - filter and search text.
 * @param props.onFilter - called with another filter.
 * @returns the view of the page.
 */
export function KeysView({ deps, place, onFilter }: {
  readonly deps: KeyListDeps
  readonly place: Pick<Place, 'keys' | 'query'>
  readonly onFilter: (filter: Place['keys']) => void
}) {
  const ui = useUi()
  const { t } = ui
  const { data, failure } = useKeys(deps.keys)
  const segments = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const [toast, end] = useEnd(heading)
  const query = place.query.trim()
  const shown = data?.keys.filter(key => (place.keys === 'all' || isWaiting(key))
    && [key.name, titleOf(t, { id: key.session.id, title: knownTitle(ui, key.session) })].some(text => text.toLowerCase().includes(query.toLowerCase())))
  const nothing = data?.keys.length === 0 ? t('noKeys') : query === '' ? t('noWaitingKeys') : t('noMatch', { query })
  return (
    <>
      <div className="dsh-session-peers-bar dsh-session-peers-log-head">
        <div>
          <h2 ref={heading} tabIndex={-1}>{t('keysForTools')}</h2>
          <p>{t('keysIntro')}</p>
        </div>
        <SegmentedControl
          id={segments}
          className="dsh-session-peers-segments dsh-session-peers-key-segments"
          label={t('keysToShow')}
          value={place.keys}
          options={[{ value: 'waiting', label: t('waitingShort') }, { value: 'all', label: t('all') }]}
          onChange={onFilter}
        />
      </div>
      <div id={`${segments}-${place.keys}-panel`} role="tabpanel" aria-labelledby={`${segments}-${place.keys}`}>
        {shown === undefined ? <Pending failure={failure} onRetry={() => { void deps.keys.read() }} /> : null}
        {shown?.length === 0 ? <Empty icon={<Outside size={40} Icon={KeyIcon} />} text={nothing} /> : null}
        {shown?.map(key => <KeyRow key={key.id} of={key} deps={deps} withSession onEnd={end} />)}
        {toast}
      </div>
    </>
  )
}
