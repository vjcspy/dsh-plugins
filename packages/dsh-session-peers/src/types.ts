/**
 * Plain types that the Host half and the browser half share: the contract of every route. No import of
 * a host module, because the browser program type-checks this file too.
 *
 * Every route answers {@link Answer}. Times are milliseconds since 1970. A `null` means "the host does
 * not know it", or what the comment of the field says. Every text that an agent wrote is untrusted.
 *
 * @module dsh-session-peers/types
 */

/** Sandbox mode of a Session; the values are the ones of the sandbox policy. */
export type Mode = 'read-only' | 'workspace-write' | 'danger-full-access'

/** Why a message needs the consent of the Human. */
export type GateReason = 'not_loaded' | 'stopped_by_human' | 'wider_permissions'

/** Number of the turn the Human stopped, `null` when the Session is not stopped. */
export type StoppedTurn = number | null | 'unknown'

/** Inputs already in the inbox of a Session; they run before a new message. Unknown until it is loaded. */
export type QueuedInputs = number | 'unknown'

/** What the Human must know before a message wakes a target. */
export interface GateFacts {
  readonly reasons: readonly GateReason[]
  readonly stoppedTurn: StoppedTurn
  readonly sandboxMode: Mode | 'unknown'
  readonly queuedInputs: QueuedInputs
}

/** Lifecycle of a request. `failed` keeps the unsent messages, and the Human can accept them again. */
export type RequestState = 'pending' | 'delivering' | 'done' | 'rejected' | 'expired' | 'failed'

/** Why a message is sent; only a question expects an answer. */
export type MessageKind = 'question' | 'answer' | 'info'

/** A thread as another record names it. */
export interface ThreadRef {
  readonly id: string
  readonly title: string
}

/** One message between two Sessions. */
export interface PeerMessage {
  readonly kind: MessageKind
  readonly text: string
  /** Set for a post that reaches its target as a message; `author`: the target started the thread. */
  readonly thread?: ThreadRef & { readonly targetIs: 'named' | 'author' }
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

/**
 * A post of the Human that did not go out, because its recipient had been stopped or had more inputs
 * waiting than the composer showed. Accept and Reject use the same route and the same revision rule.
 */
export interface ConfirmationView {
  readonly id: string
  readonly revision: number
  readonly state: RequestState
  readonly target: SessionLabel & { readonly cwd: string | null }
  readonly thread: ThreadRef
  readonly postId: string
  /** The words of the Human, all of them. */
  readonly text: string
  /** What the recipient is now. Accept is about exactly this. */
  readonly stoppedTurn: StoppedTurn
  readonly queuedInputs: QueuedInputs
  readonly problem: RequestProblem | null
  readonly createdAt: number
  readonly expiresAt: number
}

/** Where a key works, and which way an external message came. The page calls the first one "This computer". */
export type ExternalReach = 'this_machine' | 'internet'

/** Setting `externalMessages`: `off` closes the route, `this_machine` only its public way. */
export type ExternalSetting = 'off' | ExternalReach

/**
 * Source of an external message in the log. The message has two text blocks: a fixed introduction for the
 * agent, then the words from outside, unchanged and untrusted.
 */
export interface ExternalMessageSource {
  readonly kind: 'external-message'
  readonly form: 'relay'
  readonly keyId: string
  readonly keyName: string
  readonly via: ExternalReach
}

/**
 * Why an external message waits for the Human.
 *
 * - `stopped`: the Human stopped the Session before or after the message arrived.
 * - `interrupted`: DSH stopped, or the Session was loaded again, before the agent got it.
 * - `unclear`: DSH cannot tell whether the agent got it.
 * - `undeliverable`: see `problem`. Accept tries again.
 */
export type ExternalReason = 'stopped' | 'interrupted' | 'unclear' | 'undeliverable'

/** An external message in the popup. Accept and Reject use `POST decide` with the same revision rule. */
export interface ExternalRequestView {
  readonly id: string
  readonly revision: number
  readonly state: RequestState
  readonly target: SessionLabel & { readonly cwd: string | null }
  readonly key: { readonly id: string; readonly name: string }
  readonly via: ExternalReach
  readonly text: string
  readonly receivedAt: number
  readonly reason: ExternalReason
  /** What the target is now. Accept is about exactly this; the inputs that wait then run after the message. */
  readonly stoppedTurn: StoppedTurn
  readonly queuedInputs: QueuedInputs
  readonly sandboxMode: Mode | 'unknown'
  readonly problem: RequestProblem | null
  readonly createdAt: number
  /** `null` for `undeliverable`: it has no deadline, and the next start of DSH tries again. */
  readonly expiresAt: number | null
}

/** `GET requests`: what waits for the Human, and the counters of the sidebar. Polled on every page. */
export interface RequestsPayload {
  /** Plugin log lines do not reach the boot log, so the answer shows which version runs. */
  readonly version: string
  /** Setting `messaging`: agents may message and post. The Human can post in both cases. */
  readonly messaging: boolean
  /** Length of `requests`, `confirmations` and `external` together: the counter "Waiting for you". */
  readonly open: number
  /** Messages and posts of agents. */
  readonly requests: readonly RequestView[]
  /** Posts of the Human. */
  readonly confirmations: readonly ConfirmationView[]
  /** Messages of tools outside DSH. */
  readonly external: readonly ExternalRequestView[]
  /** `revision` is the one of `GET threads`; `unread` counts the threads with a post new to the Human. */
  readonly threads: { readonly revision: string; readonly unread: number }
  /**
   * Read `GET keys` again when `revision` changed. `waiting` counts the keys that wait for a message, and the ones
   * with a message that waits for the agent or for the Human.
   */
  readonly keys: { readonly revision: string; readonly waiting: number }
}

/** `POST decide` takes one decision about the revision that was on screen. */
export interface DecideBody {
  readonly id: string
  readonly revision: number
  readonly decision: 'accept' | 'reject'
}

/** Answer to `POST decide`, also present on a `409 STALE_REVISION`. Which field is set follows the id. */
export type DecidePayload =
  | { readonly request: RequestView; readonly confirmation?: undefined; readonly external?: undefined }
  | { readonly confirmation: ConfirmationView; readonly request?: undefined; readonly external?: undefined }
  | { readonly external: ExternalRequestView; readonly request?: undefined; readonly confirmation?: undefined }

/** Who wrote a post. The title is the current one, or the one at writing time when the Session is gone. */
export type Author = { readonly kind: 'human' } | { readonly kind: 'agent' } & SessionLabel

/** A tool outside DSH. The creator of the key wrote the name; who sent the message is not known. */
export interface ExternalAuthor {
  readonly kind: 'external'
  readonly keyId: string
  readonly name: string
  readonly via: ExternalReach
}

/** A file. `label` is relative to the directory of a known Session, or equal to the absolute `path`. */
export interface FileRef {
  readonly path: string
  readonly label: string
}

/**
 * What happened to one post or direct message for one Session it was addressed to.
 *
 * - `waiting_for_step`: the target runs; it gets a notice in its next step, or a message when its turn ends before that.
 * - `waits_for_run`: only an external message: the plugin keeps it until the agent is idle, then it gets a turn of its own.
 * - `sending`: the outcome is not recorded yet.
 * - `queued`: a message is in the inbox of the target.
 * - `in_log`: a notice or a `session_threads` result in the log of the target has it. Not a proof that the agent reacted to it.
 * - `awaiting_human`: see `requestId`.
 * - `rejected`, `expired`: the Human said no, or did not decide in time.
 * - `failed`: see `problem`. With a `requestId` the request stays open, and the Human can accept it again.
 * - `not_sent`: refused before it was sent (see `problem`), or the host restarted while it waited for the Human.
 * - `unknown`: the host stopped while it was sending, or before the target took the message. It is never sent
 *   again by itself; a notice tells a target that runs again about a post, and the state is then `in_log`.
 */
export type DeliveryState =
  | 'waiting_for_step' | 'waits_for_run' | 'sending' | 'queued' | 'in_log' | 'awaiting_human'
  | 'rejected' | 'expired' | 'failed' | 'not_sent' | 'unknown'

/** One addressed Session and what happened there. */
export interface DeliveryView {
  readonly session: SessionLabel
  readonly state: DeliveryState
  /** Whether this delivery started a turn of a Session that was idle, stopped or not loaded. */
  readonly woke: boolean
  /** The entry of `GET requests` to decide, only for `awaiting_human` and `failed`. */
  readonly requestId: string | null
  readonly problem: RequestProblem | null
}

/** One post of a thread. */
export interface PostView {
  readonly id: string
  /** Order of the posts, strictly increasing over all threads. `POST seen` takes it. */
  readonly seq: number
  readonly time: number
  readonly author: Author
  /** Empty only when the Human resolved or reopened the thread without a word. Show just the event line then. */
  readonly text: string
  /** The plugin posted the last words of this agent, because it answered only in its own conversation. */
  readonly copy: boolean
  readonly files: readonly FileRef[]
  /** Event line: what this post did to the thread. */
  readonly change: 'resolved' | 'reopened' | null
  /** Event lines: who wrote one of the files before this post, as known when it was written. At most 5. */
  readonly concerned: readonly { readonly session: SessionLabel; readonly file: FileRef; readonly time: number }[]
  /** The addressed Sessions. Empty: nobody was addressed. */
  readonly deliveries: readonly DeliveryView[]
  /** Session ids, each in one list at most; the addressed ones are only in `deliveries`. */
  readonly reach: {
    /**
     * Their log has a notice that names this post, or they read the thread with `session_threads` up to it or
     * further. Neither proves that the text of the post is in their log, or that the agent reacted to it.
     */
    readonly inLog: readonly string[]
    /** Running agents that get the notice at their next step. */
    readonly nextStep: readonly string[]
    /** Loaded agents that do not run and get it at their next run. Sessions that are not loaded are not counted. */
    readonly nextRun: readonly string[]
  }
}

/** One card of the thread list. */
export interface ThreadView extends ThreadRef {
  readonly state: 'open' | 'resolved'
  readonly author: Author
  /** Everybody who posted, in the order of the first post. Addressed Sessions are not in it. */
  readonly participants: readonly Author[]
  /** Files of all posts. */
  readonly files: readonly FileRef[]
  readonly posts: number
  /** Posts of others that the Human has not seen. */
  readonly unread: number
  readonly createdAt: number
  readonly lastActivity: number
  /** The newest post with a text, cut to 300 characters. */
  readonly last: { readonly author: Author; readonly text: string }
  /** Deliveries of this thread that wait for a decision of the Human. */
  readonly awaitingHuman: number
}

/** What the agent of a Session does now. */
export type Activity = 'running' | 'waiting_for_human' | 'idle' | 'stopped_by_human' | 'not_loaded'

/** One agent of the navigation and the composer. */
export interface AgentView extends SessionLabel {
  readonly activity: Activity
  /** Step of the current turn, only while it runs or waits. */
  readonly step: number | null
  /** Newest turn or step boundary; for an idle agent the moment since when it is idle. */
  readonly lastActivity: number | null
  /** Objective of its goal. `null`: it has none, or that is not known. */
  readonly goal: string | null
  /** Active Timeline tasks, at most 3. `null`: it has no Timeline, or that is not known. */
  readonly currentTasks: readonly string[] | null
  readonly cwd: string | null
  readonly model: string | null
  /**
   * Whether the Human can address it: not archived, not a subagent, not a debate. Agents that
   * cannot be addressed appear only because an old thread or message names them.
   */
  readonly addressable: boolean
  /** Show both in the composer and send them back unchanged as {@link Recipient.shown}. */
  readonly stoppedTurn: StoppedTurn
  readonly queuedInputs: QueuedInputs
}

/** A file that two or more Sessions wrote within 24 hours, by a file tool. Shell commands are not known. */
export interface SharedFileView extends FileRef {
  readonly lastChange: number
  /** Newest first. */
  readonly writers: readonly { readonly session: SessionLabel; readonly time: number; readonly operation: FileOperation }[]
}

/** What a file tool did. */
export type FileOperation = 'write' | 'edit' | 'delete' | 'move'

/**
 * `GET threads?since=<revision>`: the whole page except the posts. Poll it. When `revision` changed, also
 * read the open conversation and the open agent view again: it covers their delivery states too.
 */
export type ThreadsPayload =
  | { readonly unchanged: true; readonly revision: string }
  | {
    readonly unchanged: false
    readonly revision: string
    /** Newest activity first, resolved ones included. */
    readonly threads: readonly ThreadView[]
    /** Every loaded agent, and every Session that a thread, a message, a request or a shared file names. */
    readonly agents: readonly AgentView[]
    /** Newest change first. */
    readonly files: readonly SharedFileView[]
  }

/** `GET thread?id=<thread id>&before=<post id>`: 200 posts, without `before` the newest ones. */
export interface ThreadPayload {
  readonly thread: ThreadView
  /** Oldest first. */
  readonly posts: readonly PostView[]
  /** `before` for the next older page, `null` when there is none. */
  readonly before: string | null
}

/** One post, direct message or external message as a row names it. */
export interface MessageEntry {
  readonly id: string
  readonly time: number
  readonly author: Author | ExternalAuthor
  /** Empty only for a post that did nothing but what `change` says. */
  readonly text: string
  /** `null`: a direct message of `session_message`, or a message with an external author. */
  readonly thread: ThreadRef | null
  readonly copy: boolean
  /** Every addressed Session. */
  readonly deliveries: readonly DeliveryView[]
  /**
   * For whom a post is meant besides the addressed Sessions. This is its scope and not a delivery: who has it is in
   * `deliveries` and `reached`.
   *
   * - `all`: the first post of a thread, also one with addressees.
   * - `human`: an agent names nobody in a thread of the Human.
   * - `thread`: every other reply that names nobody, for all who take part in the thread.
   * - `null`: a reply with addressees, a direct message or an external message.
   */
  readonly audience: 'all' | 'human' | 'thread' | null
  /** Session ids, only for a post that addressed nobody: who has it, as in `reach.inLog` of {@link PostView}. */
  readonly reached: readonly string[]
  /** What the post did to the thread, as in {@link PostView}. */
  readonly change: PostView['change']
}

/**
 * One entry of what an agent sent or received. Of a received one the agent sees only its own part: `deliveries` has at
 * most this agent, none when it met the post by a notice or by reading the thread, and `reached` is empty.
 */
export interface FlowEntry extends MessageEntry {
  readonly direction: 'sent' | 'received'
}

/** `GET agent?id=<Session id>`: the newest 200 entries, newest first. */
export interface AgentPayload {
  readonly agent: AgentView
  readonly entries: readonly FlowEntry[]
  /** There are older entries that are not listed. */
  readonly more: boolean
}

/**
 * `GET messages?from=<time>&since=<revision>`: what all agents and the Human sent, as one log: everything from `from` on,
 * at least the newest 100 and at most the newest 1,000. Send back the `from` and the `revision` of the last answer. The
 * revision changes with the messages, their deliveries and who has them, not with the activity of the agents. Titles are
 * the stored ones; `GET threads` has the current ones.
 */
export type MessagesPayload =
  | { readonly unchanged: true; readonly revision: string }
  | {
    readonly unchanged: false
    readonly revision: string
    /** `time` of the oldest entry, `null` when there is none. */
    readonly from: number | null
    /** Newest first. */
    readonly entries: readonly MessageEntry[]
    /** `from` for about 100 more, `null` when the oldest one or the limit is reached. */
    readonly older: number | null
    /** The limit is reached and older ones are stored. */
    readonly cut: boolean
  }

/** One recipient, with the state the composer showed for it. */
export interface Recipient {
  readonly sessionId: string
  readonly shown: { readonly stoppedTurn: StoppedTurn; readonly queuedInputs: QueuedInputs }
}

/** `POST post`: the Human starts a thread or replies. */
export interface PostBody {
  /** 1 to 100 of `A-Z a-z 0-9 _ -`, new for every post. Repeat it only to repeat the same call: nothing is sent twice. */
  readonly clientId: string
  /** Absent: starts a thread, and `title` (1 to 120 characters) is needed. */
  readonly threadId?: string
  readonly title?: string
  /** At most 8,000 characters. May be empty only to resolve or reopen a thread, with `to: []`. */
  readonly text: string
  /** Absolute paths, at most 20. */
  readonly files?: readonly string[]
  /** `true` resolves the thread. Every other reply to a resolved thread opens it again. */
  readonly resolve?: boolean
  /** Exactly the recipients marked in the composer. `[]` only saves the post. */
  readonly to: readonly Recipient[]
}

/** Answer to `POST post`, sent when every delivery has an outcome. Loading a Session can take seconds. */
export interface PostPayload {
  readonly thread: ThreadView
  readonly post: PostView
  /** The `clientId` was known: this is the stored post, and nothing was sent by this call. */
  readonly repeated: boolean
}

/** `POST seen`: the Human has seen the thread up to the post with this `seq`. The mark never moves back. */
export interface SeenBody {
  readonly threadId: string
  readonly seq: number
}

/** Answer to `POST seen`. */
export interface SeenPayload {
  /** Threads that still have an unseen post. */
  readonly unread: number
}

/** One key for a tool outside DSH. The key itself is never here: only the answer that creates it has it. */
export interface KeyView {
  readonly id: string
  readonly name: string
  readonly session: SessionLabel
  readonly reach: ExternalReach
  readonly createdBy: 'human' | 'agent'
  readonly createdAt: number
  readonly expiresAt: number
  /** Works for any number of messages until it ends. Otherwise for one. */
  readonly reusable: boolean
  /** `used` is only a key for one message: it never expires and cannot be revoked. */
  readonly state: 'open' | 'used' | 'expired' | 'revoked'
  /** When it was used, expired or was revoked; `null` while it is open. */
  readonly endedAt: number | null
  /** Messages that arrived since the key was made. */
  readonly messages: number
  /** The ones of them that the agent does not have yet: they wait for a run or for the Human. */
  readonly waiting: number
  /**
   * The newest message that is still stored, in every state. So it can be `null` while `messages` is more than 0.
   * `requestId` as in {@link DeliveryView}.
   */
  readonly message: {
    /** The `keyId` in the source of the message. */
    readonly id: string
    readonly state: DeliveryState
    readonly requestId: string | null
    /** Sequence number of the message in the log of the Session, only for `in_log`. */
    readonly seq: number | null
    readonly receivedAt: number
  } | null
}

/** `GET keys`: the keys of all Sessions, newest first. */
export interface KeysPayload {
  /** What the setting allows. With `this_machine` no "Internet" key can be made, with `off` no key at all. */
  readonly allowed: ExternalSetting
  /**
   * The address that an "Internet" key made on this page would get. Not `confirmed`: making the key confirms it.
   * `null`: no page was open through a public address yet, so the Human cannot choose "Internet".
   */
  readonly internet: { readonly address: string; readonly confirmed: boolean } | null
  readonly keys: readonly KeyView[]
}

/** `POST key`: the Human makes a key. */
export interface CreateKeyBody {
  readonly sessionId: string
  /** 1 to 80 characters in one line. */
  readonly name: string
  /** A whole number of hours for which {@link keyEnd} knows an end. */
  readonly validHours: number
  /** Any number of messages until the key ends; absent: one message. */
  readonly reusable?: boolean
  readonly reach: ExternalReach
  /** Only for `internet`, and then needed: the address of {@link KeysPayload} that was on screen. */
  readonly address?: string
}

/** Answer to `POST key`, the only one that ever has the key. */
export interface CreateKeyPayload {
  readonly key: KeyView
  /** The key alone. */
  readonly secret: string
  /** The text for the other tool, with the key in it. */
  readonly prompt: string
}

/** `POST key-revoke`. Revoking a revoked key changes nothing and answers with it. */
export interface RevokeKeyBody {
  readonly id: string
}

/** Answer to `POST key-revoke`, also present on a `409 KEY_ENDED`. */
export interface RevokeKeyPayload {
  readonly key: KeyView
}

/**
 * Why a route refused. `400`: `INVALID_*`; `404`: `*_NOT_FOUND`; `409`: `STALE_REVISION`, `CLIENT_ID_REUSED`, and for
 * keys: `SESSION_REFUSED` (archived, a subagent, a debate or without a message), `TOO_MANY_KEYS`, `EXTERNAL_OFF` (the
 * setting), `ADDRESS_CHANGED` (read `GET keys` again), `KEY_ENDED` (used or expired, so nothing to revoke).
 */
export type ErrorCode =
  | 'METHOD_NOT_ALLOWED' | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INVALID_DECISION' | 'INVALID_POST' | 'INVALID_SEEN' | 'INVALID_QUERY' | 'INVALID_KEY'
  | 'REQUEST_NOT_FOUND' | 'THREAD_NOT_FOUND' | 'AGENT_NOT_FOUND' | 'KEY_NOT_FOUND'
  | 'SESSION_REFUSED' | 'TOO_MANY_KEYS' | 'EXTERNAL_OFF' | 'ADDRESS_CHANGED' | 'KEY_ENDED'
  | 'STALE_REVISION' | 'CLIENT_ID_REUSED'
  | 'THREADS_UNAVAILABLE'

/**
 * Envelope of every answer. `data` of a refusal is present on `409 STALE_REVISION` and `409 KEY_ENDED` only.
 * `503 THREADS_UNAVAILABLE`: the storage did not open; `requests` and `decide` still work. An answer
 * without this envelope comes from the channel itself: 401 without a credential, 403 for a guest.
 */
export type Answer<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly error: { readonly code: ErrorCode; readonly message: string }; readonly data?: T }

/**
 * When a new key ends. The one rule for the hours, in the tool, in the route and in the dialog.
 * @param validHours - what somebody chose.
 * @param now - when the key is made.
 * @returns the time; `null` when it is not a whole number of hours from 1, or no date can express the end.
 */
export function keyEnd(validHours: number, now: number): number | null {
  const end = now + validHours * 3_600_000
  // A local time can be up to one day later than the same time in UTC.
  return Number.isInteger(validHours) && validHours >= 1 && !Number.isNaN(new Date(end + 86_400_000).getTime()) ? end : null
}

const BASE = '/api/dsh-session-peers'

/**
 * Header of every signed-in request with `location.origin` of the page. A proxy in front of the host replaces
 * `Host` and `Origin`, so the page itself says under which address the Human opened it.
 */
export const PAGE_ORIGIN_HEADER = 'x-dsh-page-origin'

/** `GET`, {@link RequestsPayload}. */
export const REQUESTS_PATH = `${BASE}/requests`
/** `POST` {@link DecideBody}, {@link DecidePayload}. */
export const DECIDE_PATH = `${BASE}/decide`
/** `GET`, {@link ThreadsPayload}. */
export const THREADS_PATH = `${BASE}/threads`
/** `GET`, {@link ThreadPayload}. */
export const THREAD_PATH = `${BASE}/thread`
/** `GET`, {@link AgentPayload}. */
export const AGENT_PATH = `${BASE}/agent`
/** `GET`, {@link MessagesPayload}. */
export const MESSAGES_PATH = `${BASE}/messages`
/** `POST` {@link PostBody}, {@link PostPayload}. */
export const POST_PATH = `${BASE}/post`
/** `POST` {@link SeenBody}, {@link SeenPayload}. */
export const SEEN_PATH = `${BASE}/seen`
/** `GET`, {@link KeysPayload}. */
export const KEYS_PATH = `${BASE}/keys`
/** `POST` {@link CreateKeyBody}, {@link CreateKeyPayload}. */
export const KEY_PATH = `${BASE}/key`
/** `POST` {@link RevokeKeyBody}, {@link RevokeKeyPayload}. */
export const KEY_REVOKE_PATH = `${BASE}/key-revoke`
