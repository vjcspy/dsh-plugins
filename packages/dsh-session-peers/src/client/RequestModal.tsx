/**
 * The popup that asks the Human before a message wakes a Session.
 *
 * Accept and Reject send the revision on screen. Closing the dialog only postpones the entry: a button in
 * the corner brings it back. The dialog mounts again for every revision, so the focus always returns to
 * the message text and a second Enter never decides content that has just changed.
 *
 * @module dsh-session-peers/client/RequestModal
 */

import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { LOCALE_NAMESPACE } from './locales.ts'
import { isConfirmation, useRequests } from './requests-store.ts'
import type { RequestsStore } from './requests-store.ts'
import { UiProvider } from './ui.tsx'
import { DecisionBody, DecisionButtons } from './WaitingView.tsx'

/** Props the renderer binds for the popup. */
export type RequestModalProps = PropsLocale<typeof LOCALE_NAMESPACE>

/**
 * Bind the popup to the entries of this tab.
 * @param store - the store owned by the plugin context.
 * @returns the component of the `shell.overlay` entry.
 */
export function createRequestModal(store: RequestsStore) {
  return function RequestModal({ t }: RequestModalProps) {
    const { requests, postponed, surface } = useRequests(store)
    const visible = requests.filter(({ id }) => !postponed.has(id))
    const decision = visible[0]
    if (decision === undefined) {
      // The page and the tab list the entries themselves, and the button would cover their Send button.
      return requests.length === 0 || surface ? null : (
        <Button
          className="dsh-session-peers-waiting"
          variant="primary"
          size="sm"
          onClick={() => { store.showAll() }}
        >{t('waiting', { count: requests.length })}</Button>
      )
    }
    const [title, titleCounted] = isConfirmation(decision)
      ? ['titleConfirm', 'titleConfirmCounted'] as const
      : ['title', 'titleCounted'] as const
    return (
      <UiProvider t={t}>
        <Modal
          key={`${decision.id}:${decision.revision}`}
          open
          tone="warning"
          className="dsh-session-peers-dialog"
          contentClassName="dsh-session-peers-content"
          title={visible.length > 1 ? t(titleCounted, { total: visible.length }) : t(title)}
          closeLabel={t('later')}
          onClose={() => { store.postpone(decision.id) }}
          footer={<div className="dsh-session-peers-dialog-actions"><DecisionButtons store={store} decision={decision} /></div>}
        >
          <DecisionBody store={store} decision={decision} />
        </Modal>
      </UiProvider>
    )
  }
}
