/**
 * Facts about one Session that core does not publish: how its last turn ended, whether it takes part
 * in a debate, which thread posts it was told about, which messages
 * reached its log, whether a tool outside DSH wrote after the Human did, and whether its agent waits for an answer of the Human.
 *
 * All but the last are a Session projection, so they survive a restart and a rewind, and can be read for
 * an unloaded Session from the state cache. The last is live only: it is unknown for a wait that began before
 * the plugin was loaded.
 *
 * @module dsh-session-peers/state
 */

import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentPauseId } from '@deepseek-ai/dsh-agent'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { Session, SessionHeader, TurnEndReason } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-data'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { ExternalMessageSource } from './types.ts'

/** Key of the host-only projection. */
const STATE_KEY = 'dshSessionPeers'

/** Source kind that `dsh-debate-bridge` stamps on every prompt it sends to a debate Opponent. */
const DEBATE_SOURCE_KIND = 'debate-opponent'

/** Id prefix of the Sessions that `dsh-debate-bridge` creates. */
const DEBATE_ID_PREFIX = 'dsh-debate-'

const peerStateSchema = z.object({
  /** `normal` also covers a turn that reached its output limit. */
  lastTurnEnd: z.enum(['none', 'normal', 'user_stop', 'other']),
  /** Number of the turn the Human stopped, so that a later Stop is a different fact. */
  stoppedTurn: z.number().int().nullable(),
  /** The same, but a later turn does not clear it. Absent in a state stored before 0.4.0; read it with {@link lastStopOf}. */
  lastStop: z.number().int().nullable().optional(),
  /**
   * A message from outside reached the log after the last one of the Human. Not per turn: the result of a subagent
   * or a goal round starts turns too, and they can still do what the message asked for.
   */
  externalSinceHuman: z.literal(true).optional(),
  debate: z.boolean(),
  /** Time of the newest turn or step boundary. */
  lastActivity: z.number().nullable(),
  /** Step of the open turn. */
  step: z.number().int().nullable(),
  /** Thread posts that a notice of this plugin named in the log, as long as a notice could name them again. */
  noticed: z.array(z.string()),
  /**
   * Messages of the Human and of other Sessions that reached the log, as long as a lost one could be announced.
   * `seq` marks an external message, which is kept: its arrival is the proof that it must not be delivered again.
   */
  received: z.array(z.object({ id: z.string(), time: z.number(), seq: z.number().int().optional() })),
})

/** Source kind of the notices about threads and files. */
export const NOTICE_KIND = 'session-peers-thread'

/** Age at which a post is no longer announced. */
export const NEWS_AGE = 86_400_000

/** What one notice covers: exactly the posts and files that its lines name. */
export interface NoticeCoverage {
  readonly posts: readonly string[]
  readonly files: readonly { readonly path: string; readonly session: string }[]
}

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /** News from the threads and the file index, added to a step that runs anyway. */
    'session-peers-thread': NoticeCoverage & {
      readonly kind: 'session-peers-thread'
      readonly form: 'notice'
      readonly summary: string
    }
    /** The one message of a tool outside DSH that used a one-time key. */
    'external-message': ExternalMessageSource
  }
}

/**
 * @param source - source of a user message.
 * @returns what it covers when it is a notice of this plugin. A loaded log may hold another shape.
 */
export function coverageOf(source: { readonly kind: string }): NoticeCoverage | undefined {
  if (source.kind !== NOTICE_KIND) return undefined
  const { posts, files } = source as Partial<NoticeCoverage>
  return { posts: Array.isArray(posts) ? posts : [], files: Array.isArray(files) ? files : [] }
}

/** State of the `dshSessionPeers` projection. */
export type PeerState = z.infer<typeof peerStateSchema>

/**
 * @param state - facts of a Session.
 * @returns the turn of its last Stop by the Human, `null` when there was none.
 */
export function lastStopOf({ lastStop, stoppedTurn }: PeerState): number | null {
  return lastStop ?? stoppedTurn
}

/**
 * @param postId - id of a post.
 * @returns its sequence number, which is the time it was written.
 */
export function seqOf(postId: string): number {
  return Number(postId.slice(2))
}

/**
 * @param reason - recorded end of a turn.
 * @returns the class of this end.
 */
export function turnEndOf(reason: TurnEndReason): PeerState['lastTurnEnd'] {
  switch (reason.kind) {
    case 'completed':
    case 'max-tokens':
      return 'normal'
    case 'aborted':
      return reason.reason.kind === 'user' ? 'user_stop' : 'other'
    default:
      // `error`, `blocked`, `interrupted`, `forked` and kinds other plugins add.
      return 'other'
  }
}

const peerProjection = {
  key: STATE_KEY,
  stateVersion: 3,
  stateSchema: peerStateSchema,
  init: (): PeerState => ({ lastTurnEnd: 'none', stoppedTurn: null, debate: false, lastActivity: null, step: null, noticed: [], received: [] }),
  apply(state: PeerState, event): PeerState {
    switch (event.type) {
      case 'turn/start':
        return { ...state, lastTurnEnd: 'none', stoppedTurn: null, lastStop: lastStopOf(state), lastActivity: event.time, step: null }
      case 'step/start':
        return { ...state, lastActivity: event.time, step: event.data.step }
      case 'turn/end': {
        const lastTurnEnd = turnEndOf(event.data.reason)
        return {
          ...state, lastTurnEnd, lastActivity: event.time, step: null,
          stoppedTurn: lastTurnEnd === 'user_stop' ? event.data.turn : null,
          lastStop: lastTurnEnd === 'user_stop' ? event.data.turn : lastStopOf(state),
        }
      }
      case 'session/end-seed':
        // A fork starts idle: the Human stopped its source, not this Session.
        return event.data.inherited === true && state.lastTurnEnd !== 'none'
          ? { ...state, lastTurnEnd: 'none', stoppedTurn: null }
          : state
      case 'user/message': {
        const limit = event.time - NEWS_AGE
        const { id, source } = event.data
        if (source.kind === 'user' || source.kind === 'agent-message' || source.kind === 'external-message') {
          const isExternal = source.kind === 'external-message'
          const { externalSinceHuman, ...rest } = state
          return {
            ...rest,
            ...isExternal || (externalSinceHuman && source.kind !== 'user') ? { externalSinceHuman: true } : {},
            received: [
              ...state.received.filter(({ time, seq }) => time > limit || seq !== undefined),
              { id, time: event.time, ...isExternal ? { seq: event.seq } : {} },
            ],
          }
        }
        const posts = coverageOf(source)?.posts ?? []
        if (posts.length > 0) {
          return { ...state, noticed: [...new Set([...state.noticed, ...posts])].filter(id => seqOf(id) > limit) }
        }
        return !state.debate && (source.kind as string) === DEBATE_SOURCE_KIND ? { ...state, debate: true } : state
      }
      default:
        return state
    }
  },
} satisfies ProjectionDefinition<typeof STATE_KEY, PeerState>

/** Reads the facts above for live and stored Sessions. */
export class PeerStates {
  private readonly pauses = new WeakMap<Agent, Set<AgentPauseId>>()
  private readonly ctx: Context
  private readonly handle: ProjectionHandle<PeerState>

  private constructor(ctx: Context, handle: ProjectionHandle<PeerState>) {
    this.ctx = ctx
    this.handle = handle
    ctx.on('agent/paused', ({ agent, id }) => {
      const open = this.pauses.get(agent) ?? new Set()
      this.pauses.set(agent, open.add(id))
    })
    ctx.on('agent/resumed', ({ agent, id }) => { this.pauses.get(agent)?.delete(id) })
  }

  /**
   * Register the projection and the listeners on the plugin context.
   * @param ctx - plugin context that owns both.
   * @returns the ready reader.
   */
  static async install(ctx: Context): Promise<PeerStates> {
    return new PeerStates(ctx, await ctx.sessionProjections.register(peerProjection))
  }

  /**
   * @param session - a live Session.
   * @returns its current facts.
   */
  of(session: Session): PeerState {
    return this.handle.stateOf(session)
  }

  /**
   * Read the facts and the sandbox override of an unloaded Session without opening its log.
   * @param header - header of the stored Session.
   * @returns each fact the state cache holds; an absent one is unknown. `sandboxMode` is `null` for a
   * Session that follows the deployment default.
   */
  stored(header: SessionHeader): { readonly peer?: PeerState; readonly sandboxMode?: SandboxMode | null } {
    const states = this.ctx.sessionData.getStatesFromCache(header, [STATE_KEY, 'sandboxMode'])?.states ?? {}
    return {
      ...Object.hasOwn(states, STATE_KEY) ? { peer: states[STATE_KEY] as PeerState } : {},
      ...Object.hasOwn(states, 'sandboxMode') ? { sandboxMode: states['sandboxMode'] as SandboxMode | null } : {},
    }
  }

  /**
   * @param agent - a live agent.
   * @returns whether it waits for an approval or an answer of the Human.
   */
  isWaiting(agent: Agent): boolean {
    return (this.pauses.get(agent)?.size ?? 0) > 0
  }

  /**
   * @param agent - a live agent.
   * @returns the number of the turn the Human stopped, or `null` when the agent runs or was not stopped.
   */
  stoppedTurn(agent: Agent): number | null {
    return agent.status === 'running' ? null : this.of(agent.session).stoppedTurn
  }
}

/**
 * Recognise a debate Session; `peer` adds the evidence from its messages when it is known.
 * @param id - Session id.
 * @param peer - projection state, when available.
 * @returns whether the Session takes part in a debate.
 */
export function isDebate(id: string, peer: PeerState | undefined): boolean {
  return id.startsWith(DEBATE_ID_PREFIX) || peer?.debate === true
}
