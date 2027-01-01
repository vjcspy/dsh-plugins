/**
 * Questions that another Session or the Human asked and that have no answer yet.
 *
 * An agent sometimes answers only in its own conversation, which nobody else sees. So the last words of
 * the turn that took the question are kept, and {@link Questions.takeDue} hands them out for a copy to
 * the asker or into the thread. The store lives in memory: a host restart forgets the open questions.
 *
 * @module dsh-session-peers/questions
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { textOf } from './peek.ts'
import { turnEndOf } from './state.ts'
import type { PeerStates } from './state.ts'

/** Who asked, and where the answer belongs. */
export interface Asked {
  /** `null` is the Human. */
  readonly askerId: SessionId | null
  readonly text: string
  /** Thread of the question; absent for a direct message. */
  readonly thread?: string
}

interface Question extends Asked {
  /** The message that carries it, or the post that the target found in a notice. */
  readonly id: string
  /** Whether a turn of the target took it. */
  claimed: boolean
  /** Last text of the turn that ended with it; absent until such a turn ended normally. */
  lastWords?: string
}

interface Target {
  questions: Question[]
  /** Last text of the current turn. */
  words: string
}

/** One question that the target left without an answer. */
export interface UnansweredQuestion extends Asked {
  /** Empty when the target wrote nothing. */
  readonly lastWords: string
}

/**
 * @param agent - a loaded agent.
 * @param messageId - identity of a message.
 * @returns whether the message still waits in its inbox.
 */
export function isQueued(agent: Agent, messageId: string): boolean {
  return [...agent.inbox.nextTurn, ...agent.inbox.nextStep].some(message => message.id === messageId)
}

/** Follows every question from its delivery to its answer. */
export class Questions {
  private readonly targets = new Map<SessionId, Target>()
  private readonly ctx: Context
  private readonly states: PeerStates

  /**
   * @param ctx - plugin context that owns the listeners.
   * @param states - reader of the plugin's own Session facts.
   */
  constructor(ctx: Context, states: PeerStates) {
    this.ctx = ctx
    this.states = states
    ctx.on('agent/inbox/claimed', ({ agent, message }) => {
      for (const question of this.targets.get(agent.id)?.questions ?? []) if (question.id === message.id) question.claimed = true
    })
    ctx.on('session/event', (session, event) => {
      const target = this.targets.get(session.header.id)
      if (target === undefined) return
      if (event.type === 'turn/start') target.words = ''
      else if (event.type === 'assistant/message') target.words = textOf(event.data.message.content) || target.words
      else if (event.type === 'turn/end' && turnEndOf(event.data.reason) === 'normal') this.endTurn(session.header.id, target)
    })
  }

  /**
   * Called before the question enters the inbox, because an idle target can take it at once.
   * @param targetId - Session that is asked.
   * @param messageId - identity of the message.
   * @param asked - the question.
   */
  asked(targetId: SessionId, messageId: string, asked: Asked): void {
    this.add(targetId, { ...asked, id: messageId, claimed: false })
  }

  /**
   * A running turn of the target found a question by itself, in a notice or by reading the thread.
   * @param targetId - Session that is asked.
   * @param postId - the post that asks.
   * @param asked - the question.
   */
  found(targetId: SessionId, postId: string, asked: Asked): void {
    if (this.targets.get(targetId)?.questions.some(({ id }) => id === postId) === true) return
    this.add(targetId, { ...asked, id: postId, claimed: true })
  }

  /**
   * @param targetId - Session that was asked.
   * @param messageId - a question that did not reach its inbox.
   */
  notQueued(targetId: SessionId, messageId: string): void {
    this.keep(targetId, question => question.id !== messageId)
  }

  /**
   * Close every direct question of one asker, because the target wrote to it. A question that no turn
   * took yet stays open: the target cannot have answered it.
   * @param targetId - Session that was asked and now writes.
   * @param askerId - Session it writes to.
   */
  answered(targetId: SessionId, askerId: SessionId): void {
    this.keep(targetId, question => question.thread !== undefined || question.askerId !== askerId || !question.claimed)
  }

  /**
   * Close every question of one thread, because the target posted there.
   * @param targetId - Session that was asked and now posts.
   * @param thread - the thread.
   */
  answeredIn(targetId: SessionId, thread: string): void {
    this.keep(targetId, question => question.thread !== thread || !question.claimed)
  }

  /**
   * Take the questions that must now get a copy; each is handed out once.
   * @param agent - a target that became idle.
   * @returns nothing while it has work left or after anything but a normal end.
   */
  takeDue(agent: Agent): UnansweredQuestion[] {
    const target = this.targets.get(agent.id)
    if (target === undefined || agent.status !== 'idle' || this.states.of(agent.session).lastTurnEnd !== 'normal'
      || this.hasRunningSubagent(agent)) return []
    const due = target.questions.flatMap(question => question.lastWords === undefined ? [] : [{ ...question, lastWords: question.lastWords }])
    // A question that left the inbox outside a turn was removed there.
    this.keep(agent.id, ({ claimed, lastWords, id }) => lastWords === undefined && (claimed || isQueued(agent, id)))
    return due
  }

  private add(targetId: SessionId, question: Question): void {
    const target = this.targets.get(targetId) ?? { questions: [], words: '' }
    target.questions.push(question)
    this.targets.set(targetId, target)
  }

  private endTurn(id: SessionId, target: Target): void {
    const agent = this.ctx.agents.get(id)
    // With a running subagent the work on the question goes on: its result starts the next turn.
    if (agent === undefined || this.hasRunningSubagent(agent)) return
    for (const question of target.questions) {
      if (question.claimed && !isQueued(agent, question.id)) question.lastWords ??= target.words
    }
  }

  private hasRunningSubagent(agent: Agent): boolean {
    return (this.ctx.get('subagents')?.capacityOf(agent).running ?? 0) > 0
  }

  private keep(targetId: SessionId, wanted: (question: Question) => boolean): void {
    const target = this.targets.get(targetId)
    if (target === undefined) return
    target.questions = target.questions.filter(wanted)
    if (target.questions.length === 0) this.targets.delete(targetId)
  }
}
