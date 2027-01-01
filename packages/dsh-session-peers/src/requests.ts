/**
 * Messages that wait for the consent of the Human.
 *
 * One open request exists per sender and target. It holds the unsent messages and the facts the popup
 * shows; every change of either raises the `revision`, and a decision names the revision it is about.
 * A post of the Human gets a request of its own when its recipient shows something the Human had not seen:
 * it shares the revision and the expiry, but nobody is told about its outcome and permissions play no role.
 * These two live in memory: a host restart drops the open requests, and the sender can send again. A message
 * from outside shares the popup and the revision only: `external.ts` stores it with its decision and its deadline.
 *
 * @module dsh-session-peers/requests
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import { isWider } from './delivery.ts'
import type { Delivery, Letter, Sender } from './delivery.ts'
import type { Eligibility } from './eligibility.ts'
import type { Outcome } from './store.ts'
import type {
  ConfirmationView, DecidePayload, ExternalReach, ExternalReason, ExternalRequestView, GateFacts, RequestMessage, RequestProblem, RequestState, RequestView, ThreadRef,
} from './types.ts'

/** Answer to one decision. */
export type DecisionResult =
  | { readonly status: 'ok' | 'stale'; readonly view: DecidePayload }
  | { readonly status: 'unknown' }

/** One message of an agent that needs consent. */
export interface PendingLetter extends Letter {
  /** Sandbox mode of the sender now. */
  readonly mode: SandboxMode
  /** Called with every later state of this message. */
  readonly report: (outcome: Outcome) => void
}

/** A post of the Human that needs a second look at its recipient. */
export interface PendingPost {
  readonly thread: ThreadRef
  readonly postId: string
  readonly text: string
  /** Called with every later state of this delivery. */
  readonly report: (outcome: Outcome) => void
}

/** A message from outside that needs the Human. */
export interface PendingExternal {
  readonly key: { readonly id: string; readonly name: string }
  readonly via: ExternalReach
  readonly text: string
  readonly receivedAt: number
  readonly reason: ExternalReason
  readonly problem: RequestProblem | null
  /** `null`: it waits without an end. */
  readonly deadline: number | null
  /** @returns turn of the last Stop now: a newer one is a new fact, also when a later turn has hidden it. */
  readonly stop: () => number | null
  /** Store the Accept and go on with the delivery; rejects when nothing was stored. May ask again. */
  readonly accept: (stop: number | null) => Promise<void>
  /** Store the Reject; rejects when nothing was stored. */
  readonly reject: () => Promise<void>
  /** Called when the deadline is over. */
  readonly expired: () => void
}

interface RequestBase {
  readonly id: string
  readonly header: SessionHeader
  readonly targetTitle: string | null
  facts: GateFacts
  revision: number
  state: RequestState
  /** Revision of the newest Accept, whose repetition returns the recorded outcome. */
  acceptedRevision?: number
  problem: RequestProblem | null
  readonly createdAt: number
  expiresAt: number
  timer?: ReturnType<typeof setTimeout>
  /** Settles when a running delivery has an outcome. */
  settled: Promise<void>
}

interface PeerRequest extends RequestBase {
  readonly from: 'agent'
  readonly sender: Sender
  senderMode: SandboxMode
  readonly messages: (RequestMessage & Pick<PendingLetter, 'report'>)[]
}

interface Confirmation extends RequestBase {
  readonly from: 'human'
  readonly post: PendingPost
}

interface ExternalRequest extends RequestBase {
  readonly from: 'external'
  readonly asked: PendingExternal
  stop: number | null
}

type AnyRequest = PeerRequest | Confirmation | ExternalRequest

/** Live values of the plugin configuration. */
export interface RequestPolicy {
  /** @returns whether messages between Sessions are allowed now. */
  messaging(): boolean
  /** @returns minutes until an undecided request expires. */
  ttlMinutes(): number
}

const MAX_MESSAGES = 10
/** Decided requests kept, so that a repeated decision can return their state. */
const MAX_SETTLED = 200
/** Characters of an unsent message quoted in a note. */
const QUOTE_LIMIT = 200

const MESSAGING_OFF: RequestProblem = {
  code: 'MESSAGING_OFF',
  message: 'Messaging between Sessions is turned off in the plugin configuration.',
}

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /** A note of this plugin to the sender of a request that was not delivered. */
    'session-peers-notice': { readonly kind: 'session-peers-notice'; readonly form: 'notice'; readonly summary: string }
  }
}

function isOpen(request: AnyRequest): boolean {
  return request.state === 'pending' || request.state === 'delivering' || request.state === 'failed'
}

/**
 * @param shown - what the Human saw about a target.
 * @param now - what it is now.
 * @returns whether it was stopped again or has more inputs waiting than the Human knew.
 */
export function needsNewLook(
  shown: Pick<GateFacts, 'stoppedTurn' | 'queuedInputs'>, now: Pick<GateFacts, 'stoppedTurn' | 'queuedInputs'>,
): boolean {
  if (typeof now.stoppedTurn === 'number' && now.stoppedTurn !== shown.stoppedTurn) return true
  return Number(now.queuedInputs) > (shown.queuedInputs === 'unknown' ? 0 : shown.queuedInputs)
}

/** The same for a message of an agent, which also needs consent for wider permissions. */
function needsNewConsent(shown: GateFacts, now: GateFacts, senderMode: SandboxMode): boolean {
  return needsNewLook(shown, now) || (now.sandboxMode !== 'unknown' && isWider(senderMode, now.sandboxMode)
    && (shown.sandboxMode === 'unknown' || isWider(shown.sandboxMode, now.sandboxMode)))
}

function quote(messages: readonly RequestMessage[]): string {
  return messages.map(({ text }) => `- ${text.length > QUOTE_LIMIT ? `${text.slice(0, QUOTE_LIMIT - 1)}…` : text}`).join('\n')
}

/** Holds the requests, applies the decisions of the Human and informs the sender. */
export class PeerRequests {
  /** In creation order. */
  private readonly requests = new Map<string, AnyRequest>()
  private readonly ctx: Context
  private readonly eligibility: Eligibility
  private readonly delivery: Delivery
  private readonly policy: RequestPolicy
  private disposed = false

  /**
   * @param ctx - plugin context; its disposal drops every request.
   * @param eligibility - checks the target again after it was loaded.
   * @param delivery - reads the gate facts and admits the accepted messages.
   * @param policy - live plugin configuration.
   */
  constructor(ctx: Context, eligibility: Eligibility, delivery: Delivery, policy: RequestPolicy) {
    this.ctx = ctx
    this.eligibility = eligibility
    this.delivery = delivery
    this.policy = policy
    ctx.effect(() => () => {
      this.disposed = true
      for (const { timer } of this.requests.values()) clearTimeout(timer)
      this.requests.clear()
    }, 'dsh-session-peers: requests')
  }

  /**
   * @param senderId - Session id of the sender.
   * @param targetId - Session id of the target.
   * @returns the open request of this pair: its id, and the outcome of a delivery that runs now.
   */
  open(senderId: string, targetId: string): { readonly id: string; readonly delivering?: Promise<void> } | undefined {
    const request = this.find(senderId, targetId)
    if (request === undefined) return undefined
    return { id: request.id, ...request.state === 'delivering' ? { delivering: request.settled } : {} }
  }

  /**
   * Add one message to the open request of a pair, or open a new one. Never called for a request
   * that is being delivered.
   * @param letter - the message, and who sends it.
   * @param header - header of the target.
   * @param targetTitle - title of the target.
   * @param facts - gate facts read just before this call.
   * @returns the request id.
   * @throws HarnessError `REQUEST_FULL` when the request holds its maximum of messages.
   */
  add({ sender, mode, message, report }: PendingLetter, header: SessionHeader, targetTitle: string | null, facts: GateFacts): string {
    const expiresAt = Date.now() + this.policy.ttlMinutes() * 60_000
    const request: PeerRequest = this.find(sender.id, header.id)
      ?? { ...this.create(header, targetTitle, facts), from: 'agent', sender, senderMode: mode, messages: [] }
    if (request.messages.length >= MAX_MESSAGES) {
      throw new HarnessError(
        `${MAX_MESSAGES} messages to Session "${header.id}" already wait for the Human; do not add more until the request is decided`,
        'REQUEST_FULL',
      )
    }
    request.messages.push({ ...message, state: 'unsent', report })
    request.facts = facts
    request.revision++
    request.state = 'pending'
    request.expiresAt = expiresAt
    this.requests.set(request.id, request)
    this.armExpiry(request)
    report({ state: 'awaiting_human', requestId: request.id })
    return request.id
  }

  /**
   * Ask the Human again about one recipient of a post.
   * @param post - the post.
   * @param header - header of the recipient.
   * @param targetTitle - its title.
   * @param facts - what it is now.
   */
  confirm(post: PendingPost, header: SessionHeader, targetTitle: string | null, facts: GateFacts): void {
    const request: Confirmation = { ...this.create(header, targetTitle, facts), revision: 1, from: 'human', post }
    this.requests.set(request.id, request)
    this.armExpiry(request)
    post.report({ state: 'awaiting_human', requestId: request.id })
  }

  /**
   * Show a message from outside, or show it again with new facts. Its request has the id of its key.
   * @param asked - the message and its decisions.
   * @param header - header of the target.
   * @param targetTitle - its title.
   */
  askExternal(asked: PendingExternal, header: SessionHeader, targetTitle: string | null): void {
    const { id } = asked.key
    const before = this.requests.get(id)
    clearTimeout(before?.timer)
    const base = this.create(header, targetTitle, this.delivery.facts(undefined, header, this.ctx.agents.get(header.id)))
    const request: ExternalRequest = {
      ...base, id, from: 'external', asked, stop: asked.stop(), state: asked.problem === null ? 'pending' : 'failed', problem: asked.problem,
      // Grows across a restart too, so that no open page can decide about another state.
      revision: Math.max(base.createdAt, (before?.revision ?? 0) + 1),
      expiresAt: asked.deadline ?? Infinity,
    }
    this.requests.set(id, request)
    this.armExpiry(request)
  }

  /**
   * Close the request of a message from outside that nobody can decide any more.
   * @param id - key id.
   */
  dropExternal(id: string): void {
    clearTimeout(this.requests.get(id)?.timer)
    this.requests.delete(id)
  }

  /**
   * List what waits for the Human, with facts read now.
   * @returns the requests of agents, the posts of the Human and the messages from outside, each oldest first.
   */
  list(): { readonly requests: RequestView[]; readonly confirmations: ConfirmationView[]; readonly external: ExternalRequestView[] } {
    const open = [...this.requests.values()].filter(isOpen)
    for (const request of open) this.refresh(request)
    // Reading can expire a request.
    const views = open.filter(isOpen).map(request => this.view(request))
    return {
      requests: views.flatMap(({ request }) => request === undefined ? [] : [request]),
      confirmations: views.flatMap(({ confirmation }) => confirmation === undefined ? [] : [confirmation]),
      external: views.flatMap(({ external }) => external === undefined ? [] : [external]),
    }
  }

  /**
   * Apply one decision.
   * @param id - request id.
   * @param revision - the revision the Human saw.
   * @param decision - the answer of the Human.
   * @returns `stale` with the current request when the revision is not the current one; otherwise the
   * state after the decision. A decision on a settled request changes nothing and returns its state.
   */
  async decide(id: string, revision: number, decision: 'accept' | 'reject'): Promise<DecisionResult> {
    const request = this.requests.get(id)
    if (request === undefined) return { status: 'unknown' }
    if (request.state === 'delivering' && request.acceptedRevision === revision) await request.settled
    else if (isOpen(request) && !(request.state === 'failed' && request.acceptedRevision === revision)) {
      this.refresh(request)
      if (!isOpen(request)) return { status: 'ok', view: this.view(request) }
      if (request.revision !== revision) return { status: 'stale', view: this.view(request) }
      if (request.from === 'external') {
        await this.decideExternal(request, decision)
        // The delivery may have asked again, and then another request has its place.
        return { status: 'ok', view: this.view(this.requests.get(id) ?? request) }
      }
      if (decision === 'reject') {
        this.settle(request, 'rejected')
        this.note(request, 'The Human rejected', 'Do not send the same message again unless something changed.')
      } else if (request.from === 'agent' && !this.policy.messaging()) {
        request.problem = MESSAGING_OFF
      } else {
        request.state = 'delivering'
        request.acceptedRevision = revision
        request.problem = null
        request.settled = this.deliver(request, request.facts)
        await request.settled
      }
    }
    return { status: 'ok', view: this.view(request) }
  }

  private async decideExternal(request: ExternalRequest, decision: 'accept' | 'reject'): Promise<void> {
    const { asked, state, revision } = request
    request.state = 'delivering'
    request.acceptedRevision = revision
    const stored = decision === 'accept' ? asked.accept(request.stop) : asked.reject()
    request.settled = stored.catch(() => {})
    try {
      await stored
    } catch (error) {
      // Nothing was decided, so the same decision must be possible again.
      request.state = state
      delete request.acceptedRevision
      throw error
    }
    if (this.requests.get(request.id) === request) this.settle(request, decision === 'accept' ? 'done' : 'rejected')
  }

  /**
   * Load the target, check again and admit what was accepted.
   * @param request - the request in state `delivering`.
   * @param shown - the facts the popup showed.
   */
  private async deliver(request: PeerRequest | Confirmation, shown: GateFacts): Promise<void> {
    const { id } = request.header
    // A message added while the target loads is not what the Human accepted.
    const batch = request.from === 'agent' ? request.messages.filter(({ state }) => state === 'unsent') : []
    let agent: Agent | undefined
    let delivered = false
    try {
      if (!this.eligibility.isArchived(id)) {
        const found = await this.ctx.sessionController.resolveAgent(id)
        if ('error' in found) throw found.error
      }
      // From here to the last `admit` nothing awaits: the checks hold when the messages are queued.
      if (this.disposed) return
      agent = this.ctx.agents.get(id)
      if (request.from === 'agent' && !this.policy.messaging()) {
        request.state = 'pending'
        request.problem = MESSAGING_OFF
        return
      }
      if (Date.now() >= request.expiresAt) {
        this.expire(request)
        return
      }
      if (this.eligibility.isArchived(id)) throw new HarnessError('the Session is archived', 'TARGET_ARCHIVED')
      if (agent === undefined) throw new Error('the Session was unloaded again')
      this.eligibility.assertLive(agent)
      const facts = this.factsOf(request, agent)
      if (request.from === 'agent' ? needsNewConsent(shown, facts, request.senderMode) : needsNewLook(shown, facts)) {
        request.facts = facts
        request.revision++
        request.state = 'pending'
        return
      }
      if (request.from === 'human') {
        const { thread, text, report } = request.post
        const { messageId, targetState } = this.delivery.admit(agent, { thread: thread.id, text }, true)
        delivered = true
        report({ state: 'queued', messageId, woke: targetState === 'idle' })
      } else {
        for (const message of batch) {
          const { report, state: _state, ...content } = message
          const { messageId, targetState } = this.delivery.admit(agent, [{ sender: request.sender, message: content }], false)
          delivered = true
          message.messageId = messageId
          message.state = 'queued'
          report({ state: 'queued', messageId, woke: targetState === 'idle' })
        }
      }
      this.settle(request, 'done')
    } catch (error) {
      if (this.disposed) return
      this.fail(request, error)
    }
    if (agent !== undefined && delivered) await this.delivery.flush(agent.session)
  }

  private fail(request: AnyRequest, error: unknown): void {
    const code = error instanceof HarnessError && /^(TARGET|DELIVERY)_/.test(error.code) ? error.code : 'TARGET_UNAVAILABLE'
    request.problem = { code, message: error instanceof Error ? error.message : String(error) }
    request.state = 'failed'
    // What is left is another content than the one the Human accepted.
    request.revision++
    this.report(request, { state: 'failed', requestId: request.id, problem: request.problem })
    this.ctx.logger.warn(`request ${request.id} to Session "${request.header.id}" failed`, error)
    this.note(
      request, 'DSH could not deliver, although the Human accepted,',
      `Reason: ${code}, ${request.problem.message}. The Human can accept the messages again; do not send them a second time.`,
    )
  }

  private expire(request: AnyRequest): void {
    this.settle(request, 'expired')
    this.note(request, 'The Human did not decide in time on', 'Send it again if it still matters.')
  }

  private settle(request: AnyRequest, state: 'done' | 'rejected' | 'expired'): void {
    request.state = state
    if (state !== 'done') this.report(request, { state })
    clearTimeout(request.timer)
    const settled = [...this.requests.values()].filter(other => !isOpen(other))
    for (const old of settled.slice(0, Math.max(0, settled.length - MAX_SETTLED))) this.requests.delete(old.id)
  }

  private armExpiry(request: AnyRequest): void {
    clearTimeout(request.timer)
    if (!Number.isFinite(request.expiresAt)) return
    request.timer = setTimeout(() => {
      // A running delivery checks the expiry itself once the target is loaded.
      if (request.state !== 'delivering' && isOpen(request)) this.expire(request)
    }, Math.max(0, request.expiresAt - Date.now()))
    request.timer.unref()
  }

  /** Read the facts again; a change raises the revision. */
  private refresh(request: AnyRequest): void {
    if (request.state === 'delivering') return
    if (Date.now() >= request.expiresAt) {
      this.expire(request)
      return
    }
    const facts = this.factsOf(request, this.ctx.agents.get(request.header.id))
    const stop = request.from === 'external' ? request.asked.stop() : null
    const isSameStop = request.from !== 'external' || request.stop === stop
    if (isSameStop && JSON.stringify(facts) === JSON.stringify(request.facts)) return
    request.facts = facts
    if (request.from === 'external') request.stop = stop
    request.revision++
  }

  private create(header: SessionHeader, targetTitle: string | null, facts: GateFacts): RequestBase {
    const now = Date.now()
    return {
      id: randomUUID(), header, targetTitle, facts, revision: 0, state: 'pending', problem: null,
      createdAt: now, expiresAt: now + this.policy.ttlMinutes() * 60_000, settled: Promise.resolve(),
    }
  }

  private factsOf(request: AnyRequest, agent: Agent | undefined): GateFacts {
    return this.delivery.facts(request.from === 'agent' ? this.senderMode(request) : undefined, request.header, agent)
  }

  /** Report the state of everything that was not queued. */
  private report(request: AnyRequest, outcome: Outcome): void {
    if (request.from === 'human') request.post.report(outcome)
    else if (request.from === 'external') {
      if (outcome.state === 'expired') request.asked.expired()
    }
    else for (const { state, report } of request.messages) if (state === 'unsent') report(outcome)
  }

  /** Mode of the sender now, or the last known one when it is no longer loaded. */
  private senderMode(request: PeerRequest): SandboxMode {
    const sender = this.ctx.agents.get(request.sender.id)
    if (sender !== undefined) request.senderMode = this.delivery.modeOf(sender.session)
    return request.senderMode
  }

  /** Inform the sender without waking it; a sender that is gone is not loaded for this. */
  private note(request: AnyRequest, what: string, advice: string): void {
    // The Human sees the state of an own post in its thread, and an outside tool gets no answer.
    if (request.from !== 'agent') return
    const sender = this.ctx.agents.get(request.sender.id)
    if (sender === undefined) return
    const unsent = request.messages.filter(({ state }) => state === 'unsent')
    const queued = request.messages.flatMap(({ messageId }) => messageId === undefined ? [] : [messageId])
    const target = `Session ${request.header.id} ("${request.targetTitle ?? 'untitled'}")`
    const text = [
      `${what} your request ${request.id} to ${target}. ${advice}`,
      ...queued.length === 0 ? [] : [`Already queued there: ${queued.join(', ')}.`],
      ...unsent.length === 0 ? [] : [`Not sent:\n${quote(unsent)}`],
    ].join('\n')
    try {
      sender.inject(createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: 'session-peers-notice',
          form: 'notice',
          // The state comes first, because the bound cuts the end.
          summary: boundContextSummary(`Message ${request.state}: ${target}`),
        },
      }))
    } catch (error) {
      this.ctx.logger.warn(`note to Session "${request.sender.id}" failed`, error)
    }
  }

  private find(senderId: string, targetId: string): PeerRequest | undefined {
    for (const request of this.requests.values()) {
      if (request.from === 'agent' && isOpen(request) && request.sender.id === senderId && request.header.id === targetId) return request
    }
    return undefined
  }

  private view(request: AnyRequest): DecidePayload {
    const { id, revision, state, facts, header, targetTitle, problem, createdAt, expiresAt } = request
    const common = { id, revision, state, target: { id: header.id, title: targetTitle, cwd: header.cwd ?? null }, problem, createdAt, expiresAt }
    if (request.from === 'human') {
      const { thread, postId, text } = request.post
      return { confirmation: { ...common, thread, postId, text, stoppedTurn: facts.stoppedTurn, queuedInputs: facts.queuedInputs } }
    }
    if (request.from === 'external') {
      const { key, via, text, receivedAt, reason } = request.asked
      return {
        external: {
          ...common, key, via, text, receivedAt, reason, stoppedTurn: facts.stoppedTurn, queuedInputs: facts.queuedInputs,
          sandboxMode: facts.sandboxMode, expiresAt: request.asked.deadline,
        },
      }
    }
    return {
      request: {
        ...facts, ...common, sender: request.sender, senderSandboxMode: request.senderMode,
        messages: request.messages.map(({ report: _report, ...message }) => message),
      },
    }
  }
}
