/**
 * Delivery of one message into the inbox of a loaded Session, and the facts that decide whether the
 * Human must agree first.
 *
 * {@link Delivery.admit} is the only place of the plugin that puts a peer message into an inbox. A
 * running target never gets a waking send: between a Stop and the end of its turn such a send would
 * start a new turn. The agent takes queued work by itself after a normal turn, and the late wake
 * covers the message that arrives when it has just decided to stop.
 *
 * @module dsh-session-peers/delivery
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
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

/** What happened to one admitted message. */
export interface Admission {
  readonly messageId: string
  readonly targetState: Agent['status']
  readonly runs: 'next_step' | 'own_turn'
}

/** Characters of a title or a question in the envelope. */
const LABEL_LIMIT = 80

function label(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > LABEL_LIMIT ? `${line.slice(0, LABEL_LIMIT - 1)}…` : line
}

/** The first block, which says who writes and what the receiver has to do. */
function envelope(sender: Sender, { kind, copyOf }: PeerMessage): string {
  const from = `Session ${sender.id} ("${label(sender.title ?? 'untitled')}")`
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
   * @param senderMode - sandbox mode of the sender.
   * @param header - header of the target.
   * @param agent - its agent when it is loaded.
   * @returns the facts; no `reasons` means that the message needs no consent.
   */
  facts(senderMode: SandboxMode, header: SessionHeader, agent: Agent | undefined): GateFacts {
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
    if (sandboxMode !== 'unknown' && isWider(senderMode, sandboxMode)) reasons.push('wider_permissions')
    return { reasons, stoppedTurn, sandboxMode, queuedInputs: agent === undefined ? 'unknown' : queuedInputs(agent) }
  }

  /**
   * Put one message into the inbox of a loaded target. Synchronous, so that it can follow the
   * caller's last check directly.
   * @param target - the loaded agent.
   * @param sender - the Session the message comes from.
   * @param content - the message of the sender.
   * @param urgent - lets the message enter the running turn.
   * @returns the identity of the queued message and when it runs.
   * @throws PeersError `DELIVERY_FAILED` when nothing was queued.
   */
  admit(target: Agent, sender: Sender, content: PeerMessage, urgent: boolean): Admission {
    const message = createUserMessage({
      content: [{ type: 'text', text: envelope(sender, content) }, { type: 'text', text: content.text }],
      source: { kind: 'agent-message', form: 'relay', senderSessionId: sender.id },
    })
    const targetState = target.status
    const nextStep = targetState === 'running' && urgent
    if (content.kind === 'question') this.questions.asked(target.id, message.id, sender.id, content.text)
    try {
      if (targetState === 'idle') {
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
