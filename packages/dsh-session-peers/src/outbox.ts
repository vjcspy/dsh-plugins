/**
 * The way of every message of an agent: check the target, ask the Human when that is needed, otherwise
 * deliver.
 *
 * The tools use it, and so does the automatic copy for a question that the target answered only in its
 * own conversation. A post of a thread for a running target is not sent at all: a notice tells it in its
 * next step, and only when its turn ends before that, the post becomes a message.
 *
 * @module dsh-session-peers/outbox
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { Briefs } from './brief.ts'
import type { Admission, Delivery, Letter, Sender } from './delivery.ts'
import { PeersError } from './eligibility.ts'
import type { Eligibility } from './eligibility.ts'
import { cut } from './peek.ts'
import type { Questions, UnansweredQuestion } from './questions.ts'
import type { PeerRequests } from './requests.ts'
import type { PeerStates } from './state.ts'
import type { Outcome, Store } from './store.ts'
import type { GateReason, PeerMessage } from './types.ts'

/** What the outbox works with. */
export interface OutboxDeps {
  readonly states: PeerStates
  readonly store: Store
  readonly eligibility: Eligibility
  readonly briefs: Briefs
  readonly delivery: Delivery
  readonly questions: Questions
  readonly requests: PeerRequests
  /** @returns whether messages between Sessions are allowed now. */
  readonly messaging: () => boolean
  /**
   * Post the last words of an agent in a thread where it was asked.
   * @param agent - the agent that answered only in its own conversation.
   * @param thread - thread of the questions.
   * @param text - its last words.
   * @param silent - only the Human asked, so the copy wakes nobody.
   */
  readonly copyToThread: (agent: Agent, thread: string, text: string, silent: boolean) => Promise<void>
}

/** A post on its way to one addressed Session. */
export interface PostTicket {
  /** Called with every later state of this delivery. */
  readonly report: (outcome: Outcome) => void
  /** @returns whether the target already has the post in its log. */
  readonly known: (target: Agent) => boolean
}

/** What happened to one message. */
export type SendResult =
  | Admission & { readonly status: 'queued'; readonly durability: 'confirmed' | 'unconfirmed' }
  | { readonly status: 'awaiting_human'; readonly requestId: string; readonly reasons: (GateReason | 'earlier_request_open')[] }

/** The target runs: a notice tells it about the post in its next step. */
export interface WaitingResult {
  readonly status: 'waiting_for_step'
}

interface WaitingPost extends Letter, PostTicket {
  /** Sandbox mode of the sender when it posted, for a sender that is gone by then. */
  readonly mode: SandboxMode
}

const COPY_LIMIT = 4_000

/** Stop waiting when the call is cancelled; the operation goes on. */
async function untilAborted(operation: Promise<unknown>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  let onAbort = (): void => {}
  const aborted = new Promise<never>((_resolve, reject) => { onAbort = () => { reject(signal.reason) } })
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    await Promise.race([operation, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/** Sends the messages of the tools and the automatic copies. */
export class Outbox {
  /** Aborted when the plugin is unloaded. */
  readonly lifetime: AbortSignal
  private readonly ctx: Context
  private readonly deps: OutboxDeps
  /** Posts for running targets that no step has taken yet. */
  private readonly waiting = new Map<SessionId, WaitingPost[]>()

  /**
   * @param ctx - plugin context that owns the status listener.
   * @param deps - services of the plugin.
   */
  constructor(ctx: Context, deps: OutboxDeps) {
    this.ctx = ctx
    this.deps = deps
    const lifetime = new AbortController()
    this.lifetime = lifetime.signal
    ctx.effect(() => () => { lifetime.abort(new Error('dsh-session-peers was unloaded')) }, 'dsh-session-peers: outbox')
    ctx.on('agent/status', ({ agent, status }) => {
      if (status !== 'idle') return
      // Deferred: waking inside this event would show `running` to later listeners before `idle`.
      queueMicrotask(() => {
        if (ctx.agents.get(agent.id) !== agent) return
        // A queued message goes first; the agent is then running, and nothing is due before its next end.
        deps.delivery.wakeLate(agent)
        this.sendWaiting(agent)
        this.copyUnanswered(agent)
      })
    })
  }

  /**
   * Send one message.
   * @param sender - main agent of the Session the message comes from.
   * @param targetId - Session id of the target.
   * @param message - the message.
   * @param urgent - lets the message enter the running turn of the target.
   * @param signal - cancellation of the checks; a delivered message stays delivered.
   * @param ticket - present for a post of a thread; a running target then gets a notice instead.
   * @returns whether it was queued, waits for the Human, or waits for the next step of the target.
   * @throws HarnessError when the target or the switch refuses it; nothing was sent then.
   */
  send(sender: Agent, targetId: string, message: PeerMessage, urgent: boolean, signal: AbortSignal): Promise<SendResult>
  send(
    sender: Agent, targetId: string, message: PeerMessage, urgent: boolean, signal: AbortSignal, ticket: PostTicket,
  ): Promise<SendResult | WaitingResult>
  async send(
    sender: Agent, targetId: string, message: PeerMessage, urgent: boolean, signal: AbortSignal, ticket?: PostTicket,
  ): Promise<SendResult | WaitingResult> {
    const { eligibility, briefs, delivery, questions, requests, messaging } = this.deps
    while (true) {
      const header = await eligibility.target(sender, targetId, signal)
      // From here to the delivery nothing awaits, so every check holds when the message is queued.
      if (!messaging()) {
        throw new PeersError('the Human turned messaging between Sessions off', 'MESSAGING_OFF')
      }
      const agent: Agent | undefined = this.ctx.agents.get(header.id)
      if (agent !== undefined) eligibility.assertLive(agent)
      const from: Sender = { id: sender.session.id, title: briefs.title(sender.session) }
      const mode = delivery.modeOf(sender.session)
      if (ticket !== undefined && agent?.status === 'running') {
        this.waiting.set(agent.id, [...this.waiting.get(agent.id) ?? [], { ...ticket, sender: from, message, mode }])
        ticket.report({ state: 'waiting_for_step' })
        return { status: 'waiting_for_step' }
      }
      const open = requests.open(sender.id, header.id)
      if (open?.delivering !== undefined) {
        await untilAborted(open.delivering, signal)
        continue
      }
      const facts = delivery.facts(mode, header, agent)
      const session = { id: header.id, title: briefs.title(agent?.session ?? header) }
      const record = ticket?.report ?? this.recordDirect(from, session, message)
      // A copy answers its own question only, and a post closes the questions of its thread.
      const answers = message.copyOf === undefined && message.thread === undefined
      let admission
      try {
        if (agent === undefined || open !== undefined || facts.reasons.length > 0) {
          const requestId = requests.add({ sender: from, mode, message, report: record }, header, session.title, facts)
          if (answers) questions.answered(sender.id, header.id)
          return {
            status: 'awaiting_human',
            requestId,
            reasons: facts.reasons.length > 0 ? [...facts.reasons] : ['earlier_request_open'],
          }
        }
        admission = delivery.admit(agent, [{ sender: from, message }], urgent)
      } catch (error) {
        record(notSent(error))
        throw error
      }
      record({ state: 'queued', messageId: admission.messageId, woke: admission.targetState === 'idle' })
      if (answers) questions.answered(sender.id, header.id)
      return { ...admission, status: 'queued', durability: await delivery.flush(agent.session) }
    }
  }

  /**
   * Send the posts that no step of a target took before its turn ended, all in one message, so that they
   * cost one turn. Synchronous: what was checked holds when the message is queued.
   */
  private sendWaiting(agent: Agent): void {
    const posts = this.waiting.get(agent.id)
    // A new turn has started: the next notice covers the posts, or its end brings them back here.
    if (posts === undefined || agent.status !== 'idle') return
    this.waiting.delete(agent.id)
    const { states, eligibility, briefs, delivery, requests, messaging } = this.deps
    // After a Stop, an error or a rejected step the posts wait for the next run as an ordinary notice.
    if (states.of(agent.session).lastTurnEnd !== 'normal' || !messaging()) return
    const { header } = agent.session
    const now: WaitingPost[] = []
    try {
      eligibility.assertLive(agent)
      for (const post of posts) {
        if (post.known(agent)) continue
        const sender = this.ctx.agents.get(post.sender.id)
        const mode = sender === undefined ? post.mode : delivery.modeOf(sender.session)
        const facts = delivery.facts(mode, header, agent)
        if (facts.reasons.length === 0) now.push(post)
        else requests.add({ ...post, mode }, header, briefs.title(agent.session), facts)
      }
      const [first, ...rest] = now
      if (first === undefined) return
      const { messageId } = delivery.admit(agent, [first, ...rest], false)
      for (const { report } of now) report({ state: 'queued', messageId, woke: true })
      void delivery.flush(agent.session)
    } catch (error) {
      // The posts are still in their threads, and the next run of the target gets them as a notice.
      this.ctx.logger.warn(`Session "${agent.id}" was not woken for ${posts.length} posts`, error)
    }
  }

  private copyUnanswered(agent: Agent): void {
    const threads = new Map<string, UnansweredQuestion[]>()
    for (const question of this.deps.questions.takeDue(agent)) {
      if (question.thread === undefined) void this.copy(agent, question)
      else threads.set(question.thread, [...threads.get(question.thread) ?? [], question])
    }
    for (const [thread, questions] of threads) {
      const text = lastWords(questions.at(-1)?.lastWords ?? '')
      this.deps.copyToThread(agent, thread, text, questions.every(({ askerId }) => askerId === null)).catch((error: unknown) => {
        if (!this.lifetime.aborted) this.ctx.logger.warn(`thread "${thread}" gets no copy of the last words of Session "${agent.id}"`, error)
      })
    }
  }

  /** Give the asker what the target wrote only in its own conversation. */
  private async copy(target: Agent, question: UnansweredQuestion): Promise<void> {
    if (question.askerId === null) return
    try {
      await this.send(
        target, question.askerId, { kind: 'answer', text: lastWords(question.lastWords), copyOf: question.text }, false, this.lifetime,
      )
    } catch (error) {
      if (this.lifetime.aborted) return
      this.ctx.logger.warn(`Session "${question.askerId}" gets no copy of the last words of Session "${target.id}"`, error)
    }
  }

  private recordDirect(sender: Sender, session: { readonly id: string; readonly title: string | null }, message: PeerMessage): (outcome: Outcome) => void {
    return this.deps.store.addDirect({
      sender, text: message.text, copy: message.copyOf !== undefined, delivery: { session, state: 'sending', woke: false },
    })
  }
}

/**
 * @param error - why a message was refused before it was sent.
 * @returns the state to record.
 */
export function notSent(error: unknown): Outcome {
  return {
    state: 'not_sent',
    problem: {
      code: error instanceof HarnessError ? error.code : 'DELIVERY_FAILED',
      message: error instanceof Error ? error.message : String(error),
    },
  }
}

function lastWords(text: string): string {
  return text === '' ? '(it wrote nothing)' : cut(text, COPY_LIMIT)
}
