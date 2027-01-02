/**
 * Browser copy of everything that waits for the Human: polling, decisions and which entry is on screen.
 * The same poll carries the counter of unread threads, so a closed page costs no request of its own.
 *
 * @module dsh-session-peers/client/requests-store
 */

import { useSyncExternalStore } from 'react'
import { DECIDE_PATH, REQUESTS_PATH } from '../types.ts'
import type { ConfirmationView, DecidePayload, ExternalRequestView, RequestsPayload, RequestView } from '../types.ts'
import { read, write } from './api.ts'
import type { Failure } from './api.ts'

const POLL_MS = 2_500

/** One entry that waits for the Human: a message of an agent, a post of his own that did not go out, or a message from outside. */
export type Decision = RequestView | ConfirmationView | ExternalRequestView

/**
 * @param decision - the entry.
 * @returns whether it is the Human's own post.
 */
export function isConfirmation(decision: Decision): decision is ConfirmationView {
  return 'postId' in decision
}

/**
 * @param decision - the entry.
 * @returns whether a tool outside DSH sent it.
 */
export function isExternal(decision: Decision): decision is ExternalRequestView {
  return 'via' in decision
}

/** What the popup, "Waiting for you" and the counters render. */
export interface PopupSnapshot {
  /** Oldest first. */
  readonly requests: readonly Decision[]
  /** Entries the Human postponed in this tab. */
  readonly postponed: ReadonlySet<string>
  /** The revision each entry had when it was shown first; another one means that it changed. */
  readonly firstSeen: ReadonlyMap<string, number>
  /** Threads with a post that is new to the Human. */
  readonly unread: number
  /** Keys for outside tools: `revision` is undefined until the first answer, `waiting` is the counter. */
  readonly keys: { readonly revision: string | undefined; readonly waiting: number }
  /** Setting `messaging`, undefined until the first answer. */
  readonly messaging: boolean | undefined
  /** Whether the page or the tab is on screen; both show the waiting entries themselves. */
  readonly surface: boolean
  /** Why the last poll failed, undefined after a good one. */
  readonly failure: Failure | undefined
  /** Entry whose decision is on its way. */
  readonly busy: string | undefined
  /** Why the last decision did not reach the Host. */
  readonly error: string | undefined
}

/** Shared state of every popup mount in this tab. */
export class RequestsStore {
  private snapshot: PopupSnapshot = {
    requests: [], postponed: new Set(), firstSeen: new Map(), unread: 0, keys: { revision: undefined, waiting: 0 }, messaging: undefined, surface: false,
    failure: undefined, busy: undefined, error: undefined,
  }
  private readonly listeners = new Set<() => void>()
  /** Raised by every decision, so that a list read before it is not applied after it. */
  private epoch = 0
  private reading = false
  private surfaces = 0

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
   * Count a mounted page or tab.
   * @returns the disposer.
   */
  cover(): () => void {
    this.surfaces++
    this.update({ surface: true })
    return () => {
      this.surfaces--
      this.update({ surface: this.surfaces > 0 })
    }
  }

  /**
   * Send one decision about exactly the revision on screen.
   * @param request - the entry as it is shown.
   * @param decision - the answer of the Human.
   */
  async decide(request: Decision, decision: 'accept' | 'reject'): Promise<void> {
    if (this.snapshot.busy !== undefined) return
    this.epoch++
    this.update({ busy: request.id, error: undefined })
    const result = await write<DecidePayload>(DECIDE_PATH, { id: request.id, revision: request.revision, decision })
    // `409 STALE_REVISION` also carries the current entry; it replaces the one on screen.
    const next = result.data?.request ?? result.data?.confirmation ?? result.data?.external
    let error: string | undefined
    let { requests } = this.snapshot
    if (next !== undefined) {
      const open = next.state === 'pending' || next.state === 'delivering' || next.state === 'failed'
      requests = open
        ? requests.map(other => other.id === next.id ? next : other)
        : requests.filter(other => other.id !== next.id)
    } else if (!result.ok && result.failure.code === 'REQUEST_NOT_FOUND') {
      requests = requests.filter(other => other.id !== request.id)
    } else if (!result.ok) {
      error = result.failure.message
    }
    this.epoch++
    this.apply(requests, { busy: undefined, error })
    void this.read()
  }

  /**
   * Hide one entry in the popup until {@link showAll}; this is no decision.
   * @param id - id of the entry.
   */
  postpone(id: string): void {
    this.update({ postponed: new Set([...this.snapshot.postponed, id]), error: undefined })
  }

  /** Show every postponed entry again. */
  showAll(): void {
    this.update({ postponed: new Set() })
  }

  /** Read at once, unless a read or a decision is on its way. */
  async read(): Promise<void> {
    if (this.reading || this.snapshot.busy !== undefined) return
    const { epoch } = this
    this.reading = true
    const result = await read<RequestsPayload>(REQUESTS_PATH)
    this.reading = false
    if (epoch !== this.epoch) return
    if (!result.ok) {
      this.update({ failure: result.failure })
      return
    }
    const { requests, confirmations, external, threads, keys, messaging } = result.data
    this.apply(
      [...requests, ...confirmations, ...external].sort((a, b) => a.createdAt - b.createdAt),
      { unread: threads.unread, keys, messaging, failure: undefined },
    )
  }

  private apply(requests: readonly Decision[], change: Partial<PopupSnapshot>): void {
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
      && next.unread === this.snapshot.unread && next.messaging === this.snapshot.messaging
      && next.keys.revision === this.snapshot.keys.revision && next.keys.waiting === this.snapshot.keys.waiting
      && next.surface === this.snapshot.surface && next.failure?.message === this.snapshot.failure?.message
      && next.postponed.size === this.snapshot.postponed.size
      && next.busy === this.snapshot.busy && next.error === this.snapshot.error) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

/**
 * @param store - the store of the plugin.
 * @returns everything that waits for the Human.
 */
export const useRequests = (store: RequestsStore): PopupSnapshot => useSyncExternalStore(store.subscribe, store.getSnapshot)
