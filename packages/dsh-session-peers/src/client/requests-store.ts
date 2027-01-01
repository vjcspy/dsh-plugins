/**
 * Browser copy of the open requests: polling, decisions and which request is on screen.
 *
 * @module dsh-session-peers/client/requests-store
 */

import { DECIDE_PATH, REQUESTS_PATH } from '../types.ts'
import type { DecidePayload, RequestsPayload, RequestView } from '../types.ts'

const POLL_MS = 2_500

/** What the popup renders. */
export interface PopupSnapshot {
  readonly requests: readonly RequestView[]
  /** Requests the Human postponed in this tab. */
  readonly postponed: ReadonlySet<string>
  /** The revision each request had when it was shown first; another one means that it changed. */
  readonly firstSeen: ReadonlyMap<string, number>
  /** Request whose decision is on its way. */
  readonly busy: string | undefined
  /** Why the last decision did not reach the Host. */
  readonly error: string | undefined
}

/** Shared state of every popup mount in this tab. */
export class RequestsStore {
  private snapshot: PopupSnapshot = {
    requests: [], postponed: new Set(), firstSeen: new Map(), busy: undefined, error: undefined,
  }
  private readonly listeners = new Set<() => void>()
  /** Raised by every decision, so that a list read before it is not applied after it. */
  private epoch = 0
  private reading = false

  /**
   * @param listener - called after each change.
   * @returns the disposer.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @returns the current immutable state. */
  readonly getSnapshot = (): PopupSnapshot => this.snapshot

  /**
   * Poll while the tab is visible, and read at once when it gets visible or focused.
   * @returns the disposer that stops both.
   */
  start(): () => void {
    const read = (): void => { if (document.visibilityState === 'visible') void this.read() }
    const timer = setInterval(read, POLL_MS)
    document.addEventListener('visibilitychange', read)
    window.addEventListener('focus', read)
    read()
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('focus', read)
      this.epoch++
    }
  }

  /**
   * Send one decision about exactly the revision on screen.
   * @param request - the request as it is shown.
   * @param decision - the answer of the Human.
   */
  async decide(request: RequestView, decision: 'accept' | 'reject'): Promise<void> {
    if (this.snapshot.busy !== undefined) return
    this.epoch++
    this.update({ busy: request.id, error: undefined })
    let error: string | undefined
    let requests = this.snapshot.requests
    try {
      const response = await fetch(DECIDE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: request.id, revision: request.revision, decision }),
      })
      const answer = await response.json() as { data?: DecidePayload; error?: { message: string } }
      const next = answer.data?.request
      if (next !== undefined) {
        // `409 STALE_REVISION` also carries the current request; it replaces the one on screen.
        const open = next.state === 'pending' || next.state === 'delivering' || next.state === 'failed'
        requests = open
          ? this.snapshot.requests.map(other => other.id === next.id ? next : other)
          : this.snapshot.requests.filter(other => other.id !== next.id)
      } else if (response.status === 404) {
        requests = this.snapshot.requests.filter(other => other.id !== request.id)
      } else {
        error = answer.error?.message ?? `HTTP ${response.status}`
      }
    } catch (failure: unknown) {
      error = failure instanceof Error ? failure.message : String(failure)
    }
    this.epoch++
    this.apply(requests, { busy: undefined, error })
    void this.read()
  }

  /**
   * Hide one request until {@link showAll}; this is no decision.
   * @param id - request id.
   */
  postpone(id: string): void {
    this.update({ postponed: new Set([...this.snapshot.postponed, id]), error: undefined })
  }

  /** Show every postponed request again. */
  showAll(): void {
    this.update({ postponed: new Set() })
  }

  private async read(): Promise<void> {
    if (this.reading || this.snapshot.busy !== undefined) return
    const { epoch } = this
    this.reading = true
    try {
      const response = await fetch(REQUESTS_PATH, { credentials: 'same-origin' })
      if (!response.ok) return
      const { data } = await response.json() as { data: RequestsPayload }
      if (epoch === this.epoch) this.apply(data.requests, {})
    } catch {
      // The last state stays on screen, and the next poll tries again.
    } finally {
      this.reading = false
    }
  }

  private apply(requests: readonly RequestView[], change: Partial<PopupSnapshot>): void {
    const ids = new Set(requests.map(({ id }) => id))
    const { postponed, firstSeen } = this.snapshot
    this.update({
      ...change,
      requests,
      postponed: new Set([...postponed].filter(id => ids.has(id))),
      firstSeen: new Map(requests.map(({ id, revision }) => [id, firstSeen.get(id) ?? revision])),
    })
  }

  private update(change: Partial<PopupSnapshot>): void {
    const next = { ...this.snapshot, ...change }
    // A poll without news must not render the page again.
    if (JSON.stringify(next.requests) === JSON.stringify(this.snapshot.requests)
      && next.postponed.size === this.snapshot.postponed.size
      && next.busy === this.snapshot.busy && next.error === this.snapshot.error) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}
