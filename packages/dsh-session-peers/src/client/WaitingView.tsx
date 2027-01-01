/**
 * "Waiting for you", and the decision card that it shares with the popup and the tab: who wants to reach
 * whom, the exact text, and what the Human must know before he accepts.
 *
 * @module dsh-session-peers/client/WaitingView
 */

import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MessageKind, Mode, QueuedInputs, RequestView } from '../types.ts'
import { Avatar } from './Avatar.tsx'
import type { PeersLocaleKey } from './locales.ts'
import { isConfirmation, useRequests } from './requests-store.ts'
import type { Decision, RequestsStore } from './requests-store.ts'
import { asAuthor, Empty, PeerText, Pending, titleOf, useUi } from './ui.tsx'

const REASON = {
  not_loaded: { text: 'reasonNotLoaded', tag: 'tagNotLoaded' },
  stopped_by_human: { text: 'reasonStopped', tag: 'tagStopped' },
  wider_permissions: { text: 'reasonWider', tag: 'tagWider' },
} as const satisfies Record<RequestView['reasons'][number], { text: PeersLocaleKey; tag: PeersLocaleKey }>

const KIND_KEY = {
  question: 'kindQuestion',
  answer: 'kindAnswer',
  info: 'kindInfo',
} as const satisfies Record<MessageKind, PeersLocaleKey>

const MODE_KEY = {
  'read-only': 'modeReadOnly',
  'workspace-write': 'modeWorkspaceWrite',
  'danger-full-access': 'modeFullAccess',
  'unknown': 'modeUnknown',
} as const satisfies Record<Mode | 'unknown', PeersLocaleKey>

/** The reasons of both kinds of entries, as one sentence and one tag each. */
function reasonsOf(decision: Decision): readonly { readonly text: PeersLocaleKey; readonly tag: PeersLocaleKey }[] {
  if (!isConfirmation(decision)) return decision.reasons.map(reason => REASON[reason])
  return [
    ...typeof decision.stoppedTurn === 'number' ? [{ text: 'confirmStopped', tag: 'tagStopped' } as const] : [],
    ...decision.queuedInputs !== 0 && decision.queuedInputs !== 'unknown' ? [{ text: 'confirmQueued', tag: 'tagOlderInputs' } as const] : [],
  ]
}

function Messages({ decision }: { readonly decision: Decision }) {
  const { t } = useUi()
  const messages = isConfirmation(decision)
    ? [{ text: decision.text, label: undefined, thread: decision.thread }]
    : decision.messages.filter(({ state }) => state === 'unsent').map(({ text, kind, copyOf, thread }) => ({
      text, label: t(copyOf === undefined ? KIND_KEY[kind] : 'kindCopy'), thread,
    }))
  return (
    <div className="dsh-session-peers-messages" role="group" aria-label={t('messages')} tabIndex={0} data-modal-autofocus>
      {messages.map(({ text, label, thread }, index) => (
        <div key={index} className="dsh-session-peers-message">
          {label === undefined ? null : <span className="dsh-session-peers-kind">{label}</span>}
          {thread === undefined ? null : <span className="dsh-session-peers-kind">{t('inThread', { title: thread.title })}</span>}
          <PeerText text={text} />
        </div>
      ))}
    </div>
  )
}

function Facts({ decision }: { readonly decision: Decision }) {
  const { t } = useUi()
  const { target } = decision
  const reasons = reasonsOf(decision)
  const queued = (count: QueuedInputs): string => count === 'unknown' ? t('queuedUnknown') : t('queuedCount', { count })
  return (
    <dl className="dsh-session-peers-facts">
      <dt>{t('why')}</dt>
      <dd>
        {reasons.length === 0
          ? t(isConfirmation(decision) ? 'confirmEarlier' : 'reasonEarlier')
          : reasons.map(({ text }) => <span key={text} className="dsh-session-peers-line">{t(text)}</span>)}
      </dd>
      {isConfirmation(decision) ? null : <><dt>{t('permission')}</dt><dd>{t(MODE_KEY[decision.sandboxMode])}</dd></>}
      <dt>{t('queued')}</dt>
      <dd>{queued(decision.queuedInputs)}</dd>
      {isConfirmation(decision) ? null : <><dt>{t('from')}</dt><dd><code className="dsh-session-peers-id">{decision.sender.id}</code></dd></>}
      <dt>{t('to')}</dt>
      <dd>
        <code className="dsh-session-peers-id">{target.id}</code>
        {target.cwd === null ? null : <code className="dsh-session-peers-id">{target.cwd}</code>}
      </dd>
    </dl>
  )
}

/**
 * Render everything about one entry except the buttons.
 * @param props.store - the store of the plugin.
 * @param props.decision - the entry.
 * @returns the content of the card and of the popup.
 */
export function DecisionBody({ store, decision }: { readonly store: RequestsStore; readonly decision: Decision }) {
  const { t } = useUi()
  const { firstSeen, error } = useRequests(store)
  const { problem, target } = decision
  const sent = isConfirmation(decision) ? 0 : decision.messages.filter(({ state }) => state === 'queued').length
  return (
    <div className="dsh-session-peers-body">
      {firstSeen.get(decision.id) === decision.revision ? null : <p className="dsh-session-peers-notice" role="status">{t('changed')}</p>}
      <p className="dsh-session-peers-who">
        {isConfirmation(decision)
          ? <><Avatar who={{ kind: 'human' }} size={24} /><span>{t('yourPostTo')}</span></>
          : <><Avatar who={asAuthor(decision.sender)} size={24} /><b>{titleOf(t, decision.sender)}</b><span>{t('asks')}</span></>}
        <Avatar who={asAuthor(target)} size={24} />
        <b>{titleOf(t, target)}</b>
        {reasonsOf(decision).map(({ tag }) => <span key={tag} className="dsh-session-peers-tag" data-tone="warn">{t(tag)}</span>)}
      </p>
      {sent === 0 ? null : <p className="dsh-session-peers-notice" role="status">{t('partly', { count: sent })}</p>}
      <Messages decision={decision} />
      <Facts decision={decision} />
      {problem === null
        ? null
        : (
          <p className="dsh-session-peers-error dsh-session-peers-problem" role="alert" tabIndex={0}>
            {problem.code === 'MESSAGING_OFF' ? t('problemMessagingOff') : t('problem', { message: problem.message })}
          </p>
        )}
      {error === undefined ? null : <p className="dsh-session-peers-error dsh-session-peers-problem" role="alert" tabIndex={0}>{t('failed', { message: error })}</p>}
    </div>
  )
}

/**
 * Render Accept and Reject for exactly the revision on screen.
 * @param props.store - the store of the plugin.
 * @param props.decision - the entry.
 * @returns the two buttons, without a frame.
 */
export function DecisionButtons({ store, decision }: { readonly store: RequestsStore; readonly decision: Decision }) {
  const { t } = useUi()
  const { busy } = useRequests(store)
  const locked = busy !== undefined || decision.state === 'delivering'
  return (
    <>
      <Button className="dsh-session-peers-btn" variant="primary" disabled={locked} onClick={() => { void store.decide(decision, 'accept') }}>
        {t(busy === decision.id || decision.state === 'delivering' ? 'sending' : 'accept')}
      </Button>
      <Button className="dsh-session-peers-btn" variant="outline" disabled={locked} onClick={() => { void store.decide(decision, 'reject') }}>{t('reject')}</Button>
    </>
  )
}

/**
 * Render one entry with its buttons. Mount it again for every revision, so that a second Enter never
 * decides about content that has just changed.
 * @param props.store - the store of the plugin.
 * @param props.decision - the entry.
 * @returns the card.
 */
export function DecisionCard({ store, decision }: { readonly store: RequestsStore; readonly decision: Decision }) {
  return (
    <section className="dsh-session-peers-decision">
      <DecisionBody store={store} decision={decision} />
      <div className="dsh-session-peers-actions"><DecisionButtons store={store} decision={decision} /></div>
    </section>
  )
}

/**
 * Render the view with every entry, also the postponed ones.
 * @param props.store - the store of the plugin.
 * @returns the view.
 */
export function WaitingView({ store }: { readonly store: RequestsStore }) {
  const { t } = useUi()
  const { requests, messaging, failure } = useRequests(store)
  return (
    <>
      <h2>{t('waitingForYou')}</h2>
      <p className="dsh-session-peers-intro">{t('waitingIntro')}</p>
      {requests.map(decision => <DecisionCard key={`${decision.id}:${decision.revision}`} store={store} decision={decision} />)}
      {requests.length > 0 ? null
        : messaging === undefined
          ? <Pending failure={failure} onRetry={() => { void store.read() }} />
          : <Empty text={t('nothingWaits')} />}
    </>
  )
}
