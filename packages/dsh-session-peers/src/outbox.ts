/**
 * The way of every message: check the target, ask the Human when that is needed, otherwise deliver.
 *
 * The tool uses it, and so does the automatic copy for a question that the target answered only in its
 * own conversation.
 *
 * @module dsh-session-peers/outbox
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Briefs } from './brief.ts'
import type { Admission, Delivery } from './delivery.ts'
import { PeersError } from './eligibility.ts'
import type { Eligibility } from './eligibility.ts'
import { cut } from './peek.ts'
import type { Questions, UnansweredQuestion } from './questions.ts'
import type { PeerRequests } from './requests.ts'
import type { GateReason, PeerMessage } from './types.ts'

/** What the outbox works with. */
export interface OutboxDeps {
  readonly eligibility: Eligibility
  readonly briefs: Briefs
  readonly delivery: Delivery
  readonly questions: Questions
  readonly requests: PeerRequests
  /** @returns whether messages between Sessions are allowed now. */
  readonly messaging: () => boolean
}

/** What happened to one message. */
export type SendResult =
  | Admission & { readonly status: 'queued'; readonly durability: 'confirmed' | 'unconfirmed' }
  | { readonly status: 'awaiting_human'; readonly requestId: string; readonly reasons: (GateReason | 'earlier_request_open')[] }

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

/** Sends the messages of the tool and the automatic copies. */
export class Outbox {
  private readonly ctx: Context
  private readonly deps: OutboxDeps
  private readonly lifetime = new AbortController()

  /**
   * @param ctx - plugin context that owns the status listener.
   * @param deps - services of the plugin.
   */
  constructor(ctx: Context, deps: OutboxDeps) {
    this.ctx = ctx
    this.deps = deps
    ctx.effect(() => () => { this.lifetime.abort(new Error('dsh-session-peers was unloaded')) }, 'dsh-session-peers: outbox')
    ctx.on('agent/status', ({ agent, status }) => {
      if (status !== 'idle') return
      // Deferred: waking inside this event would show `running` to later listeners before `idle`.
      queueMicrotask(() => {
        if (ctx.agents.get(agent.id) !== agent) return
        // A queued message goes first; the agent is then running, and nothing is due before its next end.
        deps.delivery.wakeLate(agent)
        for (const question of deps.questions.takeDue(agent)) void this.copy(agent, question)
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
   * @returns whether it was queued or waits for the Human.
   * @throws HarnessError when the target or the switch refuses it; nothing was sent then.
   */
  async send(sender: Agent, targetId: string, message: PeerMessage, urgent: boolean, signal: AbortSignal): Promise<SendResult> {
    const { eligibility, briefs, delivery, questions, requests, messaging } = this.deps
    while (true) {
      const header = await eligibility.target(sender, targetId, signal)
      // From here to the delivery nothing awaits, so every check holds when the message is queued.
      if (!messaging()) {
        throw new PeersError('the Human turned messaging between Sessions off', 'MESSAGING_OFF')
      }
      const agent: Agent | undefined = this.ctx.agents.get(header.id)
      if (agent !== undefined) eligibility.assertLive(agent)
      const open = requests.open(sender.id, header.id)
      if (open?.delivering !== undefined) {
        await untilAborted(open.delivering, signal)
        continue
      }
      const title = briefs.title(sender.session)
      const facts = delivery.facts(delivery.modeOf(sender.session), header, agent)
      if (agent === undefined || open !== undefined || facts.reasons.length > 0) {
        const targetTitle = briefs.title(agent?.session ?? header)
        const requestId = requests.add(sender, title, header, targetTitle, message, facts)
        if (message.copyOf === undefined) questions.answered(sender.id, header.id)
        return {
          status: 'awaiting_human',
          requestId,
          reasons: facts.reasons.length > 0 ? [...facts.reasons] : ['earlier_request_open'],
        }
      }
      const admission = delivery.admit(agent, { id: sender.session.id, title }, message, urgent)
      // A copy answers its own question only.
      if (message.copyOf === undefined) questions.answered(sender.id, header.id)
      return { ...admission, status: 'queued', durability: await delivery.flush(agent.session) }
    }
  }

  /** Give the asker what the target wrote only in its own conversation. */
  private async copy(target: Agent, question: UnansweredQuestion): Promise<void> {
    const text = question.lastWords === '' ? '(it wrote nothing)' : cut(question.lastWords, COPY_LIMIT)
    try {
      await this.send(target, question.askerId, { kind: 'answer', text, copyOf: question.text }, false, this.lifetime.signal)
    } catch (error) {
      if (this.lifetime.signal.aborted) return
      this.ctx.logger.warn(`Session "${question.askerId}" gets no copy of the last words of Session "${target.id}"`, error)
    }
  }
}
