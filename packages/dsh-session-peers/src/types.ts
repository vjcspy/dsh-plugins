/**
 * Plain types that the Host half and the popup share. No import of a host module, because the browser
 * program type-checks this file too.
 *
 * @module dsh-session-peers/types
 */

/** Sandbox mode of a Session; the values are the ones of the sandbox policy. */
export type Mode = 'read-only' | 'workspace-write' | 'danger-full-access'

/** Why a message needs the consent of the Human. */
export type GateReason = 'not_loaded' | 'stopped_by_human' | 'wider_permissions'

/** What the Human must know before a message wakes a target. */
export interface GateFacts {
  readonly reasons: readonly GateReason[]
  /** Number of the turn the Human stopped, `null` when the target is not stopped. */
  readonly stoppedTurn: number | null | 'unknown'
  readonly sandboxMode: Mode | 'unknown'
  /** Inputs already in the inbox of the target; they run before the message. */
  readonly queuedInputs: number | 'unknown'
}

/** Lifecycle of a request. `failed` keeps the unsent messages, and the Human can accept them again. */
export type RequestState = 'pending' | 'delivering' | 'done' | 'rejected' | 'expired' | 'failed'

/** Why a message is sent; only a question expects an answer. */
export type MessageKind = 'question' | 'answer' | 'info'

/** One message between two Sessions. */
export interface PeerMessage {
  readonly kind: MessageKind
  readonly text: string
  /** The question this message answers as an automatic copy of what its Session wrote last. */
  readonly copyOf?: string
}

/** One message of a request. */
export interface RequestMessage extends PeerMessage {
  state: 'unsent' | 'queued'
  /** Identity in the inbox of the target, once queued. */
  messageId?: string
}

/** Why the last Accept did not finish. */
export interface RequestProblem {
  readonly code: string
  readonly message: string
}

/** One Session as the popup names it. */
export interface SessionLabel {
  readonly id: string
  readonly title: string | null
}

/** What the popup receives for one request. */
export interface RequestView extends GateFacts {
  readonly id: string
  readonly revision: number
  readonly state: RequestState
  readonly sender: SessionLabel
  readonly senderSandboxMode: Mode
  readonly target: SessionLabel & { readonly cwd: string | null }
  readonly messages: readonly Readonly<RequestMessage>[]
  readonly problem: RequestProblem | null
  readonly createdAt: number
  readonly expiresAt: number
}

/** Payload of `GET requests`. Plugin log lines do not reach the boot log, so it also shows what runs. */
export interface RequestsPayload {
  readonly version: string
  readonly messaging: boolean
  readonly open: number
  readonly requests: readonly RequestView[]
}

/** Payload of `POST decide`, also present on a `409 STALE_REVISION`. */
export interface DecidePayload {
  readonly request: RequestView
}

/** Lists the open requests. */
export const REQUESTS_PATH = '/api/dsh-session-peers/requests'

/** Takes one decision of the Human. */
export const DECIDE_PATH = '/api/dsh-session-peers/decide'
