/**
 * Messages that wait for the consent of the Human.
 *
 * One open request exists per sender and target. It holds the unsent messages and the facts the popup
 * shows; every change of either raises the `revision`, and a decision names the revision it is about.
 * The store lives in memory: a host restart drops the open requests, and the sender can send again.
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
import type { Delivery, Sender } from './delivery.ts'
import type { Eligibility } from './eligibility.ts'
import type { GateFacts, PeerMessage, RequestMessage, RequestProblem, RequestState, RequestView } from './types.ts'

/** Answer to one decision. */
export type DecisionResult =
  | { readonly status: 'ok' | 'stale'; readonly request: RequestView }
  | { readonly status: 'unknown' }

interface PeerRequest {
  readonly id: string
  readonly sender: Sender
  senderMode: SandboxMode
  readonly header: SessionHeader
  readonly targetTitle: string | null
  readonly messages: RequestMessage[]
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

function isOpen(request: PeerRequest): boolean {
  return request.state === 'pending' || request.state === 'delivering' || request.state === 'failed'
}

/** Whether the target shows something the Human has not seen and would want to know before it runs. */
function needsNewConsent(shown: GateFacts, now: GateFacts, senderMode: SandboxMode): boolean {
  if (now.sandboxMode !== 'unknown' && isWider(senderMode, now.sandboxMode)
    && (shown.sandboxMode === 'unknown' || isWider(shown.sandboxMode, now.sandboxMode))) return true
  if (typeof now.stoppedTurn === 'number' && now.stoppedTurn !== shown.stoppedTurn) return true
  return Number(now.queuedInputs) > (shown.queuedInputs === 'unknown' ? 0 : shown.queuedInputs)
}

function quote(messages: readonly RequestMessage[]): string {
  return messages.map(({ text }) => `- ${text.length > QUOTE_LIMIT ? `${text.slice(0, QUOTE_LIMIT - 1)}…` : text}`).join('\n')
}

/** Holds the requests, applies the decisions of the Human and informs the sender. */
export class PeerRequests {
  /** In creation order. */
  private readonly requests = new Map<string, PeerRequest>()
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
   * @param sender - the calling agent.
   * @param senderTitle - title of its Session.
   * @param header - header of the target.
   * @param targetTitle - title of the target.
   * @param content - the message.
   * @param facts - gate facts read just before this call.
   * @returns the request id.
   * @throws HarnessError `REQUEST_FULL` when the request holds its maximum of messages.
   */
  add(
    sender: Agent, senderTitle: string | null, header: SessionHeader, targetTitle: string | null,
    content: PeerMessage, facts: GateFacts,
  ): string {
    const now = Date.now()
    const expiresAt = now + this.policy.ttlMinutes() * 60_000
    const message: RequestMessage = { ...content, state: 'unsent' }
    const known = this.find(sender.id, header.id)
    const request: PeerRequest = known ?? {
      id: randomUUID(),
      sender: { id: sender.session.id, title: senderTitle },
      senderMode: this.delivery.modeOf(sender.session),
      header, targetTitle, messages: [], facts, revision: 0, state: 'pending', problem: null,
      createdAt: now, expiresAt, settled: Promise.resolve(),
    }
    if (request.messages.length >= MAX_MESSAGES) {
      throw new HarnessError(
        `${MAX_MESSAGES} messages to Session "${header.id}" already wait for the Human; do not add more until the request is decided`,
        'REQUEST_FULL',
      )
    }
    request.messages.push(message)
    request.facts = facts
    request.revision++
    request.state = 'pending'
    request.expiresAt = expiresAt
    this.requests.set(request.id, request)
    this.armExpiry(request)
    return request.id
  }

  /**
   * List the open requests with facts read now.
   * @returns what the popup shows, oldest first.
   */
  list(): RequestView[] {
    const open = [...this.requests.values()].filter(isOpen)
    for (const request of open) this.refresh(request)
    // Reading can expire a request.
    return open.filter(isOpen).map(request => this.view(request))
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
      if (!isOpen(request)) return { status: 'ok', request: this.view(request) }
      if (request.revision !== revision) return { status: 'stale', request: this.view(request) }
      if (decision === 'reject') {
        this.settle(request, 'rejected')
        this.note(request, 'The Human rejected', 'Do not send the same message again unless something changed.')
      } else if (!this.policy.messaging()) {
        request.problem = MESSAGING_OFF
      } else {
        request.state = 'delivering'
        request.acceptedRevision = revision
        request.problem = null
        request.settled = this.deliver(request, request.facts, request.messages.filter(({ state }) => state === 'unsent'))
        await request.settled
      }
    }
    return { status: 'ok', request: this.view(request) }
  }

  /**
   * Load the target, check again and admit the accepted messages.
   * @param request - the request in state `delivering`.
   * @param shown - the facts the popup showed.
   * @param batch - the messages the popup showed.
   */
  private async deliver(request: PeerRequest, shown: GateFacts, batch: readonly RequestMessage[]): Promise<void> {
    const { id } = request.header
    let agent: Agent | undefined
    try {
      if (!this.eligibility.isArchived(id)) {
        const found = await this.ctx.sessionController.resolveAgent(id)
        if ('error' in found) throw found.error
      }
      // From here to the last `admit` nothing awaits: the checks hold when the messages are queued.
      if (this.disposed) return
      agent = this.ctx.agents.get(id)
      if (!this.policy.messaging()) {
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
      const facts = this.delivery.facts(this.senderMode(request), request.header, agent)
      if (needsNewConsent(shown, facts, request.senderMode)) {
        request.facts = facts
        request.revision++
        request.state = 'pending'
        return
      }
      for (const message of batch) {
        message.messageId = this.delivery.admit(agent, request.sender, message, false).messageId
        message.state = 'queued'
      }
      this.settle(request, 'done')
    } catch (error) {
      if (this.disposed) return
      this.fail(request, error)
    }
    if (agent !== undefined && batch.some(({ state }) => state === 'queued')) await this.delivery.flush(agent.session)
  }

  private fail(request: PeerRequest, error: unknown): void {
    const code = error instanceof HarnessError && /^(TARGET|DELIVERY)_/.test(error.code) ? error.code : 'TARGET_UNAVAILABLE'
    request.problem = { code, message: error instanceof Error ? error.message : String(error) }
    request.state = 'failed'
    // What is left is another content than the one the Human accepted.
    request.revision++
    this.ctx.logger.warn(`request ${request.id} to Session "${request.header.id}" failed`, error)
    this.note(
      request, 'DSH could not deliver, although the Human accepted,',
      `Reason: ${code}, ${request.problem.message}. The Human can accept the messages again; do not send them a second time.`,
    )
  }

  private expire(request: PeerRequest): void {
    this.settle(request, 'expired')
    this.note(request, 'The Human did not decide in time on', 'Send it again if it still matters.')
  }

  private settle(request: PeerRequest, state: 'done' | 'rejected' | 'expired'): void {
    request.state = state
    clearTimeout(request.timer)
    const settled = [...this.requests.values()].filter(other => !isOpen(other))
    for (const old of settled.slice(0, Math.max(0, settled.length - MAX_SETTLED))) this.requests.delete(old.id)
  }

  private armExpiry(request: PeerRequest): void {
    clearTimeout(request.timer)
    request.timer = setTimeout(() => {
      // A running delivery checks the expiry itself once the target is loaded.
      if (request.state !== 'delivering' && isOpen(request)) this.expire(request)
    }, Math.max(0, request.expiresAt - Date.now()))
    request.timer.unref()
  }

  /** Read the facts again; a change raises the revision. */
  private refresh(request: PeerRequest): void {
    if (request.state === 'delivering') return
    if (Date.now() >= request.expiresAt) {
      this.expire(request)
      return
    }
    const facts = this.delivery.facts(this.senderMode(request), request.header, this.ctx.agents.get(request.header.id))
    if (JSON.stringify(facts) === JSON.stringify(request.facts)) return
    request.facts = facts
    request.revision++
  }

  /** Mode of the sender now, or the last known one when it is no longer loaded. */
  private senderMode(request: PeerRequest): SandboxMode {
    const sender = this.ctx.agents.get(request.sender.id)
    if (sender !== undefined) request.senderMode = this.delivery.modeOf(sender.session)
    return request.senderMode
  }

  /** Inform the sender without waking it; a sender that is gone is not loaded for this. */
  private note(request: PeerRequest, what: string, advice: string): void {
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
      if (isOpen(request) && request.sender.id === senderId && request.header.id === targetId) return request
    }
    return undefined
  }

  private view(request: PeerRequest): RequestView {
    return {
      ...request.facts,
      id: request.id,
      revision: request.revision,
      state: request.state,
      sender: request.sender,
      senderSandboxMode: request.senderMode,
      target: { id: request.header.id, title: request.targetTitle, cwd: request.header.cwd ?? null },
      messages: request.messages.map(message => ({ ...message })),
      problem: request.problem,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
    }
  }
}
