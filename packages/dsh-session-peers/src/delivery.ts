/**
 * Delivery of messages into the inbox of a loaded Session, and the facts that decide whether the
 * Human must agree first.
 *
 * {@link Delivery.admit} is the only place of the plugin that puts a message into an inbox. A
 * running target never gets a waking send: between a Stop and the end of its turn such a send would
 * start a new turn. The agent takes queued work by itself after a normal turn, and the late wake
 * covers the message that arrives when it has just decided to stop.
 *
 * @module dsh-session-peers/delivery
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { WIDER_MODES } from '@deepseek-ai/dsh-sandbox'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { Session, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { PeersError } from './eligibility.ts'
import { isQueued } from './questions.ts'
import type { Questions } from './questions.ts'
import type { PeerStates } from './state.ts'
import type { GateFacts, GateReason, PeerMessage } from './types.ts'

/** The Session a message comes from. */
export interface Sender {
  readonly id: SessionId
  readonly title: string | null
}

/** One message of an agent, or several posts of different agents that go into one message. */
export interface Letter {
  readonly sender: Sender
  readonly message: PeerMessage
}

/** A post of the Human in a thread. */
export interface HumanPost {
  readonly thread: string
  readonly text: string
}

/** What happened to one admitted message. */
export interface Admission {
  readonly messageId: string
  readonly targetState: Agent['status']
  readonly runs: 'next_step' | 'own_turn'
}

/** Characters of a title or a question in the envelope. */
const LABEL_LIMIT = 80

/**
 * @param text - a title, a name or a path that somebody else chose.
 * @param limit - maximum length of the result.
 * @returns one line without control characters.
 */
export function label(text: string, limit = LABEL_LIMIT): string {
  const line = text.replace(/[\p{C}\s]+/gu, ' ').trim()
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line
}

/**
 * @param session - a Session.
 * @returns how a text for a model names it.
 */
export function nameOf(session: { readonly id: string; readonly title: string | null }): string {
  return `Session ${session.id} ("${label(session.title ?? 'untitled')}")`
}

/** The first block, which says who writes and what the receiver has to do. */
function envelope(sender: Sender, { kind, copyOf, thread }: PeerMessage): string {
  const from = nameOf(sender)
  if (thread !== undefined) {
    const name = `${thread.id} ("${label(thread.title)}")`
    if (copyOf !== undefined) {
      return `${from} ended its turn without a post in your thread ${name}. These are its last words there, copied automatically: `
    }
    return thread.targetIs === 'author'
      ? `${from} replied in your thread ${name}: `
      : `${from} names you in thread ${name}. Others see your answer only there: answer with session_thread_post, thread_id "${thread.id}": `
  }
  if (copyOf !== undefined) {
    return `${from} ended its turn without sending you an answer to "${label(copyOf)}". These are its last words there, copied automatically: `
  }
  switch (kind) {
    case 'question':
      return `${from} asks you a question. It cannot see this conversation. Answer with session_message, kind "answer", session_id "${sender.id}": `
    case 'answer':
      return `${from} answers your question: `
    case 'info':
      return `${from} informs you, no answer is needed: `
  }
}

/**
 * @param mode - mode the comparison starts from.
 * @param other - mode to compare.
 * @returns whether `other` permits more than `mode`.
 */
export function isWider(mode: SandboxMode, other: SandboxMode): boolean {
  return WIDER_MODES[mode]?.includes(other) === true
}

/**
 * @param agent - a loaded agent.
 * @returns how many inputs wait in its inbox.
 */
export function queuedInputs(agent: Agent): number {
  return agent.inbox.nextTurn.length + agent.inbox.nextStep.length
}

/** Reads the gate facts and delivers messages. */
export class Delivery {
  /** Messages sent without a wake that may still need one. */
  private readonly parked = new WeakMap<Agent, Set<string>>()
  private readonly ctx: Context
  private readonly states: PeerStates
  private readonly questions: Questions

  /**
   * @param ctx - plugin context.
   * @param states - reader of the plugin's own Session facts.
   * @param questions - learns of every question that is delivered.
   */
  constructor(ctx: Context, states: PeerStates, questions: Questions) {
    this.ctx = ctx
    this.states = states
    this.questions = questions
  }

  /**
   * @param session - a loaded Session.
   * @returns the sandbox mode its tools run with.
   */
  modeOf(session: Session): SandboxMode {
    return this.ctx.sandboxPolicy.resolve({ session }).mode
  }

  /**
   * Read the gate facts of a target.
   * @param senderMode - sandbox mode of the sender; absent for the Human, whose message needs no comparison.
   * @param header - header of the target.
   * @param agent - its agent when it is loaded.
   * @returns the facts; no `reasons` means that the message needs no consent.
   */
  facts(senderMode: SandboxMode | undefined, header: SessionHeader, agent: Agent | undefined): GateFacts {
    let sandboxMode: GateFacts['sandboxMode']
    let stoppedTurn: GateFacts['stoppedTurn']
    if (agent === undefined) {
      const stored = this.states.stored(header)
      // A stored `null` follows the deployment default.
      sandboxMode = stored.sandboxMode === undefined
        ? 'unknown'
        : stored.sandboxMode ?? this.ctx.sandboxPolicy.resolve().mode
      stoppedTurn = stored.peer === undefined ? 'unknown' : stored.peer.stoppedTurn
    } else {
      sandboxMode = this.modeOf(agent.session)
      stoppedTurn = this.states.stoppedTurn(agent)
    }
    const reasons: GateReason[] = []
    if (agent === undefined) reasons.push('not_loaded')
    if (typeof stoppedTurn === 'number') reasons.push('stopped_by_human')
    if (senderMode !== undefined && sandboxMode !== 'unknown' && isWider(senderMode, sandboxMode)) reasons.push('wider_permissions')
    return { reasons, stoppedTurn, sandboxMode, queuedInputs: agent === undefined ? 'unknown' : queuedInputs(agent) }
  }

  /**
   * Put one message into the inbox of a loaded target. Synchronous, so that it can follow the
   * caller's last check directly.
   * @param target - the loaded agent.
   * @param content - what agents wrote, what the Human wrote, or a complete message from outside.
   * @param urgent - lets the message enter the running turn. A message from outside never does: its caller has
   * reserved the idle agent, and the message goes first into the turn that starts when the reservation ends.
   * @returns the identity of the queued message and when it runs.
   * @throws PeersError `DELIVERY_FAILED` when nothing was queued.
   */
  admit(target: Agent, content: readonly [Letter, ...Letter[]] | HumanPost | UserMessage, urgent: boolean): Admission {
    const message = 'role' in content ? freezeMessage(content) : 'thread' in content
      ? createUserMessage({
        // Only the constant prefix, the thread id and the words of the Human: nothing an agent wrote may get the authority of the Human.
        content: [
          { type: 'text', text: `In thread ${content.thread} the Human wrote (answer there with session_thread_post, thread_id "${content.thread}"):` },
          { type: 'text', text: content.text },
        ],
        source: { kind: 'user' },
      })
      : createUserMessage({
        content: content.flatMap(({ sender, message: letter }) => [
          { type: 'text' as const, text: envelope(sender, letter) }, { type: 'text' as const, text: letter.text },
        ]),
        source: { kind: 'agent-message', form: 'relay', senderSessionId: content[0].sender.id },
      })
    const targetState = target.status
    const nextStep = targetState === 'running' && urgent
    if ('thread' in content) this.questions.asked(target.id, message.id, { askerId: null, ...content })
    else if (!('role' in content)) {
      for (const { sender, message: { kind, text, thread } } of content) {
        if (kind !== 'question') continue
        this.questions.asked(target.id, message.id, { askerId: sender.id, text, ...thread === undefined ? {} : { thread: thread.id } })
      }
    }
    try {
      if ('role' in content) {
        target.inbox.prepend('next-turn', message)
        target.wake()
      } else if (targetState === 'idle') {
        target.followup(message)
      } else {
        // Registered first: the event that ends the turn must find the message.
        const parked = this.parked.get(target) ?? new Set()
        this.parked.set(target, parked.add(message.id))
        if (nextStep) target.inject(message)
        else target.send(message, 'next-turn', false)
      }
    } catch (error) {
      // A listener can throw after the message was queued; a second send would then duplicate it.
      if (!isQueued(target, message.id)) {
        this.questions.notQueued(target.id, message.id)
        throw new PeersError(
          `the message was not queued in Session "${target.id}": ${error instanceof Error ? error.message : String(error)}`,
          'DELIVERY_FAILED',
        )
      }
      this.ctx.logger.warn(`message ${message.id} was queued, and a listener failed afterwards`, error)
    }
    return { messageId: message.id, targetState, runs: nextStep ? 'next_step' : 'own_turn' }
  }

  /**
   * Write the inbox of a target to storage. A failure never means that the message was not queued.
   * @param session - Session of the target.
   * @returns whether storage confirmed the write.
   */
  async flush(session: Session): Promise<'confirmed' | 'unconfirmed'> {
    try {
      return await this.ctx.sessions.flush(session) ? 'confirmed' : 'unconfirmed'
    } catch (error) {
      this.ctx.logger.warn(`flush of Session "${session.id}" failed after a message was queued`, error)
      return 'unconfirmed'
    }
  }

  /**
   * Wake an agent that stopped after a normal turn while a message of this plugin was being queued.
   * @param agent - an agent that became idle.
   */
  wakeLate(agent: Agent): void {
    const parked = this.parked.get(agent)
    if (parked === undefined) return
    for (const id of parked) if (!isQueued(agent, id)) parked.delete(id)
    if (parked.size > 0) {
      // After a Stop, an error or a rejected step the message waits for the next prompt, as any queued input does.
      if (agent.status !== 'idle' || this.states.of(agent.session).lastTurnEnd !== 'normal') return
      agent.wake()
    }
    this.parked.delete(agent)
  }
}
