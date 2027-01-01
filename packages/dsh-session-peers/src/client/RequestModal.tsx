/**
 * The popup that asks the Human before a message wakes a Session.
 *
 * Accept and Reject send the revision on screen. Closing the dialog only postpones the request: a
 * button in the corner brings it back. The dialog mounts again for every revision, so the focus always
 * returns to the message text and a second Enter never decides content that has just changed.
 *
 * @module dsh-session-peers/client/RequestModal
 */

import { useSyncExternalStore } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { MessageKind, RequestView, SessionLabel } from '../types.ts'
import type { PeersLocaleKey } from './locales.ts'
import type { RequestsStore } from './requests-store.ts'

/** Locale namespace of the popup and the configuration page. */
export const LOCALE_NAMESPACE = 'dshSessionPeers'

/** Props the renderer binds for the popup. */
export type RequestModalProps = PropsLocale<typeof LOCALE_NAMESPACE>

const REASON_KEY = {
  not_loaded: 'reasonNotLoaded',
  stopped_by_human: 'reasonStopped',
  wider_permissions: 'reasonWider',
} as const satisfies Record<RequestView['reasons'][number], PeersLocaleKey>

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
} as const satisfies Record<RequestView['sandboxMode'], PeersLocaleKey>

/**
 * Bind the popup to the requests of this tab.
 * @param store - the store owned by the plugin context.
 * @returns the component of the `shell.overlay` entry.
 */
export function createRequestModal(store: RequestsStore) {
  return function RequestModal({ t }: RequestModalProps) {
    const { requests, postponed, firstSeen, busy, error } = useSyncExternalStore(store.subscribe, store.getSnapshot)
    const visible = requests.filter(({ id }) => !postponed.has(id))
    const request = visible[0]
    if (request === undefined) {
      return requests.length === 0 ? null : (
        <Button
          className="dsh-session-peers-waiting"
          variant="primary"
          size="sm"
          onClick={() => { store.showAll() }}
        >{t('waiting', { count: requests.length })}</Button>
      )
    }

    const name = ({ title }: SessionLabel): string => title ?? t('untitled')
    const label = (session: SessionLabel) => (
      <>
        <strong>{name(session)}</strong>
        <code className="dsh-session-peers-id">{session.id}</code>
      </>
    )
    const unsent = request.messages.filter(({ state }) => state === 'unsent')
    const queued = request.messages.length - unsent.length
    const locked = busy !== undefined || request.state === 'delivering'
    const problem = request.problem === null
      ? undefined
      : request.problem.code === 'MESSAGING_OFF' ? t('problemMessagingOff') : t('problem', { message: request.problem.message })

    return (
      <Modal
        key={`${request.id}:${request.revision}`}
        open
        tone="warning"
        className="dsh-session-peers-dialog"
        contentClassName="dsh-session-peers-content"
        title={visible.length > 1 ? t('titleCounted', { total: visible.length }) : t('title')}
        closeLabel={t('later')}
        onClose={() => { store.postpone(request.id) }}
        footer={(
          <>
            <Button variant="outline" disabled={locked} onClick={() => { void store.decide(request, 'reject') }}>{t('reject')}</Button>
            <Button variant="primary" disabled={locked} onClick={() => { void store.decide(request, 'accept') }}>
              {locked ? t('sending') : t('accept')}
            </Button>
          </>
        )}
      >
        <div className="dsh-session-peers-body">
          {firstSeen.get(request.id) === request.revision
            ? null
            : <p className="dsh-session-peers-notice" role="status">{t('changed')}</p>}
          <dl className="dsh-session-peers-facts">
            <dt>{t('from')}</dt>
            <dd>{label(request.sender)}</dd>
            <dt>{t('to')}</dt>
            <dd>
              {label(request.target)}
              {request.target.cwd === null ? null : <span className="dsh-session-peers-id">{request.target.cwd}</span>}
            </dd>
            <dt>{t('why')}</dt>
            <dd>
              {request.reasons.length === 0
                ? t('reasonEarlier')
                : request.reasons.map(reason => <span key={reason} className="dsh-session-peers-line">{t(REASON_KEY[reason])}</span>)}
            </dd>
            <dt>{t('permission')}</dt>
            <dd>{t(MODE_KEY[request.sandboxMode])}</dd>
            <dt>{t('queued')}</dt>
            <dd>{request.queuedInputs === 'unknown' ? t('queuedUnknown') : t('queuedCount', { count: request.queuedInputs })}</dd>
          </dl>
          {queued === 0 ? null : <p className="dsh-session-peers-notice" role="status">{t('partly', { count: queued })}</p>}
          <div className="dsh-session-peers-messages" role="group" aria-label={t('messages')} tabIndex={0} data-modal-autofocus>
            {unsent.map(({ kind, text, copyOf }, index) => (
              <div key={index} className="dsh-session-peers-message">
                <span className="dsh-session-peers-kind">{t(copyOf === undefined ? KIND_KEY[kind] : 'kindCopy')}</span>
                <pre className="dsh-session-peers-text">{text}</pre>
              </div>
            ))}
          </div>
          {problem === undefined ? null : <p className="dsh-session-peers-error" role="alert">{problem}</p>}
          {error === undefined ? null : <p className="dsh-session-peers-error" role="alert">{t('failed', { message: error })}</p>}
        </div>
      </Modal>
    )
  }
}
