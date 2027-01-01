/**
 * Who may use the tools, and which Sessions they reach. Every refusal has a stable code.
 *
 * @module dsh-session-peers/eligibility
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-workspace'
import { isDebate } from './state.ts'
import type { PeerState, PeerStates } from './state.ts'

/** Refusals callers distinguish without parsing a message. */
export type PeersErrorCode =
  | 'NOT_ROOT_AGENT'
  | 'TARGET_SELF'
  | 'TARGET_NOT_FOUND'
  | 'TARGET_ARCHIVED'
  | 'TARGET_NOT_ADDRESSABLE'
  | 'TARGET_UNAVAILABLE'
  | 'MESSAGING_OFF'
  | 'THREAD_NOT_FOUND'
  | 'DELIVERY_FAILED'
  | 'INVALID_KEY'
  | 'EXTERNAL_OFF'
  | 'TOO_MANY_KEYS'
  | 'NO_PUBLIC_ADDRESS'
  | 'EXTERNAL_MESSAGE'

/** A refused tool call or an undeliverable request; nothing was queued by the refused operation. */
export class PeersError extends HarnessError {
  override readonly code: PeersErrorCode

  /**
   * @param message - what is wrong and what to do instead.
   * @param code - stable failure class.
   */
  constructor(message: string, code: PeersErrorCode) {
    super(message, code)
    this.name = 'PeersError'
    this.code = code
  }
}

/** What a stored id may look like; anything else cannot name a Session. */
const SESSION_ID = /^[\w.-]{1,200}$/

/**
 * @param header - Session header.
 * @returns whether it is a top-level Session. A `rewind` child takes the place of its archived source.
 */
export function isRoot(header: SessionHeader): boolean {
  return header.origin === undefined || header.origin === 'rewind'
}

/**
 * @param header - Session header.
 * @returns whether its agent gets the tools. A debate Opponent judges alone, so it gets none.
 */
export function isPeer(header: SessionHeader): boolean {
  return isRoot(header) && !isDebate(header.id, undefined)
}

/** Checks callers and targets against the current state of the host. */
export class Eligibility {
  private readonly ctx: Context
  private readonly states: PeerStates

  /**
   * @param ctx - plugin context.
   * @param states - reader of the plugin's own Session facts.
   */
  constructor(ctx: Context, states: PeerStates) {
    this.ctx = ctx
    this.states = states
  }

  /**
   * Refuse every caller that is not the main agent of a top-level Session.
   * @param agent - the calling agent of a tool execution.
   * @returns the caller.
   * @throws PeersError `NOT_ROOT_AGENT`.
   */
  caller(agent: Agent | undefined): Agent {
    if (agent !== undefined && isPeer(agent.session.header)) return agent
    throw new PeersError('only the main agent of a top-level Session may use this tool', 'NOT_ROOT_AGENT')
  }

  /**
   * @param id - Session id.
   * @returns whether the Session is archived.
   */
  isArchived(id: SessionId): boolean {
    return this.ctx.workspaceRegistry.archivedSessionIds.includes(id)
  }

  /**
   * Whether `session_peers` may show a Session that is not archived.
   * @param header - its header.
   * @param peer - its projection state, when known.
   * @param blank - whether it has no turn yet, when known.
   * @returns true for a top-level Session with work in it that takes part in no debate.
   */
  isAddressable(header: SessionHeader, peer: PeerState | undefined, blank: boolean | undefined): boolean {
    return isRoot(header) && blank !== true && !isDebate(header.id, peer)
  }

  /**
   * @param agent - a loaded agent.
   * @returns whether other agents and the Human can address it.
   */
  isLivePeer({ session }: Agent): boolean {
    return !this.isArchived(session.id)
      && this.isAddressable(session.header, this.states.of(session), this.ctx.sessionQuery.getListMetadata(session).blank)
  }

  /**
   * Check one loaded target synchronously, so that a delivery can follow without an `await` between.
   * @param agent - the agent registered for the target id.
   * @throws PeersError with the first code that applies.
   */
  assertLive(agent: Agent): void {
    const { session } = agent
    this.assertTarget(session.header, this.states.of(session), this.ctx.sessionQuery.getListMetadata(session).blank)
  }

  /**
   * Find a target by id and check it. Its agent may load, unload or change before the caller
   * continues, so a delivery looks the agent up again and calls {@link assertLive}.
   * @param caller - the calling agent.
   * @param rawId - Session id as the model wrote it.
   * @param signal - cancellation of the stored lookup.
   * @returns the header of the loaded or stored Session.
   * @throws PeersError with the first code that applies.
   */
  async target(caller: Agent, rawId: string, signal: AbortSignal): Promise<SessionHeader> {
    if (rawId.trim() === caller.id) throw new PeersError('this is your own Session', 'TARGET_SELF')
    return await this.find(rawId, signal)
  }

  /**
   * Find a target that the Human or an agent named, and check it as {@link target} does.
   * @param rawId - Session id.
   * @param signal - cancellation of the stored lookup.
   * @returns the header of the loaded or stored Session.
   * @throws PeersError with the first code that applies.
   */
  async find(rawId: string, signal: AbortSignal): Promise<SessionHeader> {
    const id = brandString<SessionId>(rawId.trim())
    const live = this.ctx.agents.get(id)
    if (live !== undefined) {
      this.assertLive(live)
      return live.session.header
    }
    const records = SESSION_ID.test(id)
      ? await this.ctx.sessionQuery.filterSessions([{ kind: 'id', values: [id] }], signal)
      : []
    signal.throwIfAborted()
    const header = records[0]?.header
    if (header === undefined) {
      throw new PeersError(`Session "${id}" does not exist; session_peers lists the ids`, 'TARGET_NOT_FOUND')
    }
    const blank = this.ctx.sessionProjections
      .getProjectionsFromCache(header, ['sessionListMetadata'])?.values.sessionListMetadata?.blank
    this.assertTarget(header, this.states.stored(header).peer, blank)
    return header
  }

  private assertTarget(header: SessionHeader, peer: PeerState | undefined, blank: boolean | undefined): void {
    if (this.isArchived(header.id)) {
      throw new PeersError(`Session "${header.id}" is archived`, 'TARGET_ARCHIVED')
    }
    if (!this.isAddressable(header, peer, blank)) {
      throw new PeersError(
        `Session "${header.id}" cannot be addressed: it is a subagent, a side conversation, a debate or a Session without any turn`,
        'TARGET_NOT_ADDRESSABLE',
      )
    }
  }
}
