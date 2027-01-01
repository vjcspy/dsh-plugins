/**
 * What this browser knows about a Session that a message names, and the way to open it.
 *
 * It asks the two lists that `openSession` of the core itself works on, because a click on a Session that is
 * archived or not in them ends on an empty page or throws. A stored Session can be missing in the list, so
 * `missing` is no proof that it was deleted.
 *
 * @module dsh-session-peers/client/session-links
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: the `ctx.sessions` and `ctx.workspaces` declarations.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Reads the history back to an external message that the Human wants to see. */
    externalMessage: unknown
  }
}

/** Whether a click can open a Session. `unknown`: the lists are not here yet. */
export type SessionState = 'open' | 'archived' | 'missing' | 'unknown'

interface Core {
  readonly sessions: Context['sessions']
  readonly workspaces: Context['workspaces']
  readonly openSession: (id: string) => void
}

/** The Sessions of the core, for every name on the page and in the tab. Works before the services are there. */
export class SessionLinks {
  private core: Core | undefined
  private readonly listeners = new Set<() => void>()
  /** The list `archived` was made from; the core replaces it with every change. */
  private archivedIds: readonly string[] = []
  private archived: ReadonlySet<string> = new Set()

  /**
   * @param sessions - Session list of the core.
   * @param workspaces - holds the archived Sessions.
   * @param openSession - shows a Session in the main view.
   * @returns the function that ends the connection.
   */
  connect(sessions: Core['sessions'], workspaces: Core['workspaces'], openSession: Core['openSession']): () => void {
    this.core = { sessions, workspaces, openSession }
    const stops = [sessions.list, workspaces.list].map(list => list.subscribe(this.notify))
    this.notify()
    return () => {
      for (const stop of stops) stop()
      this.core = undefined
      this.notify()
    }
  }

  /**
   * @param listener - called when a state or a title may have changed.
   * @returns the function that removes it.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * @param id - Session id.
   * @returns whether it can be opened now.
   */
  stateOf(id: string): SessionState {
    if (this.core === undefined) return 'unknown'
    const { phase, archivedSessionIds } = this.core.workspaces.list.getSnapshot()
    if (phase === 'pending' || this.core.sessions.list.getSnapshot().phase === 'pending') return 'unknown'
    if (this.row(id) === undefined) return 'missing'
    if (archivedSessionIds !== this.archivedIds) {
      this.archivedIds = archivedSessionIds
      this.archived = new Set(archivedSessionIds)
    }
    return this.archived.has(id) ? 'archived' : 'open'
  }

  /**
   * @param id - Session id.
   * @returns its title in the list, for a Session that the host sends without one.
   */
  titleOf(id: string): string | undefined {
    return this.row(id)?.title
  }

  /**
   * Open a Session, unless it became impossible after the last paint.
   * @param id - Session id.
   */
  open(id: string): void {
    if (this.stateOf(id) === 'open') this.core?.openSession(id)
  }

  /**
   * Read the history of a Session back to one event, so that its row is in the chat. Nothing happens when that is not
   * possible: the Human is in the Session then, only not at the row.
   * @param id - Session id.
   * @param seq - sequence number of the event in the log.
   */
  async reveal(id: string, seq: number): Promise<void> {
    await this.core?.sessions
      .using(id as SessionId, { source: 'externalMessage' }, ({ binding }) => binding.session.loadThrough(seq as SessionSeq))
      .catch(() => undefined)
  }

  /**
   * @param id - Session id.
   * @returns whether a key can be made for it, as far as this browser knows; the host decides.
   */
  takesKey(id: string): boolean {
    const row = this.row(id)
    return row !== undefined && !row.blank && row.origin !== 'subagent' && row.origin !== 'side'
  }

  private row(id: string) {
    return this.core?.sessions.list.getSnapshot().byId[id as SessionId]
  }

  private readonly notify = (): void => {
    for (const listener of this.listeners) listener()
  }
}
