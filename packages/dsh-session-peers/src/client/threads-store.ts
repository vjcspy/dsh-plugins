/**
 * Browser copy of the threads: polling, the open conversations and agent views, where the Human is, and
 * his drafts. It belongs to the plugin and not to a component, so a change of page loses nothing.
 *
 * @module dsh-session-peers/client/threads-store
 */

import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { RefObject, UIEvent } from 'react'
import { AGENT_PATH, MESSAGES_PATH, POST_PATH, SEEN_PATH, THREAD_PATH, THREADS_PATH } from '../types.ts'
import type {
  AgentPayload, FileRef, MessagesPayload, PostBody, PostPayload, SeenPayload, ThreadPayload, ThreadsPayload,
} from '../types.ts'
import { read, write } from './api.ts'
import type { Failure } from './api.ts'

const POLL_MS = 2_000

/** Key of the full page in {@link ThreadsSnapshot.places}; a tab uses the id of its Session. */
export const PAGE = 'page'

const NEW = 'new:'

/**
 * @param about - what the new thread is about; each has its own draft.
 * @returns the key that stands for the thread until it exists.
 */
export const newThread = (about: string): string => NEW + about

/**
 * @param thread - a thread id or the key of a new thread.
 * @returns whether the thread does not exist yet.
 */
export const isNewThread = (thread: string): boolean => thread.startsWith(NEW)

/** The full answer of `GET threads`. */
export type Board = Extract<ThreadsPayload, { readonly unchanged: false }>

/** The full answer of `GET messages`. */
type Log = Extract<MessagesPayload, { readonly unchanged: false }>

/** A row of the log and its distance from the top of the pane. */
export interface RowPosition {
  readonly id: string | undefined
  readonly top: number
}

/** One thing that was read and is read again when the revision of the board changes. */
export interface Loaded<T> {
  /** The last good answer; it stays when a later read fails. */
  readonly data: T | undefined
  readonly failure: Failure | undefined
  /** Revision of the board when it was read, undefined: read it again. */
  readonly revision: string | undefined
}

/** View of the full page. `agents` exists only where the navigation has no room for the agents. */
export type View = 'threads' | 'messages' | 'keys' | 'waiting' | 'files' | 'agents' | 'agent'

/** Where the Human is on one surface. */
export interface Place {
  readonly view: View
  readonly agent: string | undefined
  /** Thread id or {@link newThread} key. */
  readonly thread: string | undefined
  /** The Human opened the conversation himself; it then covers the list where both do not fit. */
  readonly opened: boolean
  readonly filter: 'open' | 'resolved' | 'all'
  readonly flow: 'all' | 'sent' | 'received'
  /** Filter of the log. */
  readonly kind: 'all' | 'threads' | 'direct'
  /** Filter of the one-time keys. */
  readonly keys: 'waiting' | 'all'
  readonly query: string
}

/** What the Human wrote and did not send yet. */
export interface Draft {
  readonly title: string
  readonly text: string
  readonly files: readonly FileRef[]
  /** Recipients the Human marked or unmarked, by Session id. */
  readonly to: ReadonlyMap<string, boolean>
  readonly sending: boolean
  readonly failure: Failure | undefined
  /** The call that got no answer. The same content repeats exactly this call, so nothing is sent twice. */
  readonly attempt: PostBody | undefined
}

/** Everything the page and the tab render. */
export interface ThreadsSnapshot {
  readonly board: Board | undefined
  /** Why the last poll failed, undefined after a good one. */
  readonly failure: Failure | undefined
  readonly conversations: ReadonlyMap<string, Loaded<ThreadPayload>>
  readonly agents: ReadonlyMap<string, Loaded<AgentPayload>>
  /** The log of all messages. */
  readonly messages: Loaded<Log> | undefined
  readonly places: ReadonlyMap<string, Place>
  readonly drafts: ReadonlyMap<string, Draft>
}

const START: Place = { view: 'threads', agent: undefined, thread: undefined, opened: false, filter: 'open', flow: 'all', kind: 'all', keys: 'waiting', query: '' }
const EMPTY: Draft = { title: '', text: '', files: [], to: new Map(), sending: false, failure: undefined, attempt: undefined }

/** `crypto.randomUUID` is missing on a page that is served by plain HTTP from another machine. */
const clientId = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('')

const contentOf = ({ threadId, title, text, files, resolve, to }: Omit<PostBody, 'clientId'>): string =>
  JSON.stringify([threadId, title, text, files, resolve, to.map(({ sessionId }) => sessionId)])

/** Put the newest page under the older ones that are already on screen. */
function withOlder(held: ThreadPayload | undefined, next: ThreadPayload): ThreadPayload {
  const first = next.posts[0]
  if (held === undefined || first === undefined) return next
  // No overlap means that more than one page is new; the older posts would then leave a gap.
  const overlap = held.posts.findIndex(({ seq }) => seq >= first.seq)
  return overlap <= 0 ? next : { ...next, posts: [...held.posts.slice(0, overlap), ...next.posts], before: held.before }
}

const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V): ReadonlyMap<K, V> => new Map(map).set(key, value)

/** One of the two maps of {@link Loaded} entries. */
interface Table<T> {
  readonly get: () => ReadonlyMap<string, Loaded<T>>
  readonly set: (entries: ReadonlyMap<string, Loaded<T>>) => void
}

/** Shared state of the page and of every tab. */
export class ThreadsStore {
  /** Scroll positions by surface and list. They change on every frame, so they are not part of the snapshot. */
  readonly scroll = new Map<string, number>()
  /** The same for the log, by filter and search: where its rows were. Empty at the top. */
  readonly logRows = new Map<string, readonly RowPosition[]>()

  private snapshot: ThreadsSnapshot = {
    board: undefined, failure: undefined, conversations: new Map(), agents: new Map(), messages: undefined,
    places: new Map(), drafts: new Map(),
  }
  private readonly conversations: Table<ThreadPayload> = {
    get: () => this.snapshot.conversations,
    set: (conversations) => { this.update({ conversations }) },
  }
  private readonly agents: Table<AgentPayload> = {
    get: () => this.snapshot.agents,
    set: (agents) => { this.update({ agents }) },
  }
  private readonly listeners = new Set<() => void>()
  /** Open conversations, agent views and the log, each with the number of components that show it. */
  private readonly open = new Map<string, { readonly reload: () => Promise<void>; shown: number }>()
  /** Newest read or write per key; the answer of an older read is dropped. */
  private readonly epochs = new Map<string, number>()
  /** Oldest message of the log that is wanted, undefined: only the newest page. */
  private logFrom: number | undefined
  private readonly seenUpTo = new Map<string, number>()
  private surfaces = 0
  private timer: ReturnType<typeof setInterval> | undefined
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
  readonly getSnapshot = (): ThreadsSnapshot => this.snapshot

  /**
   * Poll while at least one surface is mounted and the browser tab is visible.
   * @returns the disposer.
   */
  watch(): () => void {
    this.surfaces++
    if (this.surfaces === 1) {
      this.timer = setInterval(this.tick, POLL_MS)
      document.addEventListener('visibilitychange', this.tick)
    }
    this.tick()
    return () => {
      this.surfaces--
      if (this.surfaces > 0) return
      clearInterval(this.timer)
      document.removeEventListener('visibilitychange', this.tick)
    }
  }

  /** Read the board, and then everything open that is older than it. */
  async refresh(): Promise<void> {
    if (this.reading) return
    this.reading = true
    const epoch = this.begin(THREADS_PATH)
    try {
      const result = await read<ThreadsPayload>(THREADS_PATH, { since: this.snapshot.board?.revision })
      // A post got through meanwhile, and this answer may not have it; the next poll does.
      if (this.epochs.get(THREADS_PATH) !== epoch) return
      if (!result.ok) {
        this.update({ failure: result.failure })
        return
      }
      if (!result.data.unchanged) this.update({ board: result.data, failure: undefined })
      else if (this.snapshot.failure !== undefined) this.update({ failure: undefined })
      await Promise.all([...this.open.values()].map(({ reload }) => reload()))
    } finally {
      this.reading = false
    }
  }

  /**
   * Keep one conversation loaded and current.
   * @param id - thread id.
   * @returns the disposer.
   */
  showThread(id: string): () => void {
    return this.show(`thread ${id}`, () => this.load(this.conversations, THREAD_PATH, id, withOlder))
  }

  /**
   * Keep what one agent sent and received loaded and current.
   * @param id - Session id.
   * @returns the disposer.
   */
  showAgent(id: string): () => void {
    return this.show(`agent ${id}`, () => this.load(this.agents, AGENT_PATH, id, (_held, next) => next))
  }

  /**
   * Put the next older page above an open conversation.
   * @param id - thread id.
   */
  async loadOlder(id: string): Promise<void> {
    const before = this.snapshot.conversations.get(id)?.data?.before
    if (before === undefined || before === null) return
    const result = await read<ThreadPayload>(THREAD_PATH, { id, before })
    const held = this.snapshot.conversations.get(id)
    if (held?.data === undefined || held.data.before !== before) return
    this.update({
      conversations: withEntry(this.snapshot.conversations, id, result.ok
        ? { ...held, data: { ...held.data, posts: [...result.data.posts, ...held.data.posts], before: result.data.before } }
        : { ...held, failure: result.failure }),
    })
  }

  /**
   * Keep the log loaded and current, as far back as the Human has read it.
   * @returns the disposer.
   */
  showMessages(): () => void {
    return this.show(MESSAGES_PATH, () => this.loadMessages())
  }

  /** Put about 100 older messages at the end of the log. */
  async loadOlderMessages(): Promise<void> {
    const held = this.snapshot.messages
    if (held?.data === undefined || held.data.older === null) return
    this.logFrom = held.data.older
    this.update({ messages: { ...held, revision: undefined } })
    await this.loadMessages()
  }

  /**
   * @param surface - {@link PAGE} or a Session id.
   * @returns where the Human is there.
   */
  place(surface: string): Place {
    return this.snapshot.places.get(surface) ?? START
  }

  /**
   * Move on one surface. A conversation that gets opened starts at its newest post, and the log at its newest page.
   * @param surface - {@link PAGE} or a Session id.
   * @param change - what is different from now on.
   */
  go(surface: string, change: Partial<Place>): void {
    if (change.opened === true) this.scroll.delete(`${surface} conversation`)
    if (change.view === 'messages' && this.place(surface).view !== 'messages') {
      this.logFrom = undefined
      this.begin(MESSAGES_PATH)
      this.update({ messages: undefined })
      this.logRows.clear()
    }
    this.update({ places: withEntry(this.snapshot.places, surface, { ...this.place(surface), ...change }) })
  }

  /**
   * @param key - thread id or {@link newThread} key.
   * @returns the draft, empty when there is none.
   */
  draft(key: string): Draft {
    return this.snapshot.drafts.get(key) ?? EMPTY
  }

  /**
   * @param key - thread id or {@link newThread} key.
   * @param change - the changed fields.
   */
  edit(key: string, change: Partial<Draft>): void {
    this.update({ drafts: withEntry(this.snapshot.drafts, key, { ...this.draft(key), ...change }) })
  }

  /**
   * Send a post. The draft stays when it did not get through, and a second call while it is on its way does nothing.
   * @param key - draft to lock, and to drop after success.
   * @param content - the post; `to` has the facts that were on screen.
   * @returns the stored post, undefined when it did not get through.
   */
  async send(key: string, content: Omit<PostBody, 'clientId'>): Promise<PostPayload | undefined> {
    const { sending, attempt: last } = this.draft(key)
    if (sending) return undefined
    const attempt = last !== undefined && contentOf(last) === contentOf(content) ? last : { ...content, clientId: clientId() }
    this.edit(key, { sending: true, failure: undefined, attempt })
    const result = await write<PostPayload>(POST_PATH, attempt)
    if (!result.ok) {
      // A refusal of the plugin is final. Without one the post may have arrived, and only the same id is safe.
      this.edit(key, { sending: false, failure: result.failure, attempt: result.failure.code === undefined ? attempt : undefined })
      return undefined
    }
    const drafts = new Map(this.snapshot.drafts)
    drafts.delete(key)
    this.update({ drafts })
    this.insert(result.data)
    void this.refresh()
    return result.data
  }

  /**
   * Close or reopen a thread without a word.
   * @param threadId - the thread.
   * @param resolve - true closes it.
   */
  async setResolved(threadId: string, resolve: boolean): Promise<void> {
    await this.send(stateKey(threadId), { threadId, text: '', to: [], ...resolve ? { resolve } : {} })
  }

  /**
   * Move the read mark of the Human.
   * @param threadId - the thread.
   * @param seq - newest post he has seen, with everything new before it.
   */
  async markSeen(threadId: string, seq: number): Promise<void> {
    if (seq <= (this.seenUpTo.get(threadId) ?? 0)) return
    this.seenUpTo.set(threadId, seq)
    const result = await write<SeenPayload>(SEEN_PATH, { threadId, seq })
    if (result.ok) void this.refresh()
    else this.seenUpTo.delete(threadId)
  }

  private readonly tick = (): void => {
    if (document.visibilityState === 'visible') void this.refresh()
  }

  private show(key: string, reload: () => Promise<void>): () => void {
    const entry = this.open.get(key) ?? { reload, shown: 0 }
    entry.shown++
    this.open.set(key, entry)
    void entry.reload()
    return () => {
      entry.shown--
      if (entry.shown === 0) this.open.delete(key)
    }
  }

  private async load<T>(table: Table<T>, path: string, id: string, merge: (held: T | undefined, next: T) => T): Promise<void> {
    const revision = this.snapshot.board?.revision
    const loaded = table.get().get(id)?.revision
    if (loaded !== undefined && loaded === revision) return
    const epoch = this.begin(id)
    const result = await read<T>(path, { id })
    if (this.epochs.get(id) !== epoch) return
    const held = table.get().get(id) ?? { data: undefined, failure: undefined, revision: undefined }
    table.set(withEntry(table.get(), id, result.ok
      ? { data: merge(held.data, result.data), failure: undefined, revision }
      // What is gone stays gone until something changes; any other failure is tried again with the next poll.
      : { ...held, failure: result.failure, revision: isGone(result.failure) ? revision : undefined }))
  }

  private async loadMessages(): Promise<void> {
    const revision = this.snapshot.board?.revision
    const held = this.snapshot.messages ?? { data: undefined, failure: undefined, revision: undefined }
    if (held.revision !== undefined && held.revision === revision) return
    const epoch = this.begin(MESSAGES_PATH)
    const result = await read<MessagesPayload>(MESSAGES_PATH, { from: this.logFrom?.toString(), since: held.data?.revision })
    if (this.epochs.get(MESSAGES_PATH) !== epoch) return
    if (!result.ok) {
      this.update({ messages: { ...held, failure: result.failure, revision: undefined } })
      return
    }
    const data = result.data.unchanged ? held.data : result.data
    this.logFrom = data?.from ?? undefined
    this.update({ messages: { data, failure: undefined, revision } })
  }

  /** Show a stored post at once; the next poll brings everything else that it changed. */
  private insert({ thread, post }: PostPayload): void {
    const { board } = this.snapshot
    this.begin(THREADS_PATH)
    this.begin(thread.id)
    const held = this.snapshot.conversations.get(thread.id)?.data
    const posts = held?.posts.filter(({ id }) => id !== post.id) ?? []
    const isWhole = held !== undefined || thread.posts === 1
    this.update({
      ...isWhole
        ? {
          conversations: withEntry(this.snapshot.conversations, thread.id, {
            data: { thread, posts: [...posts, post], before: held?.before ?? null }, failure: undefined, revision: undefined,
          }),
        }
        : {},
      ...board === undefined ? {} : { board: { ...board, threads: [thread, ...board.threads.filter(({ id }) => id !== thread.id)] } },
    })
  }

  private begin(id: string): number {
    const epoch = (this.epochs.get(id) ?? 0) + 1
    this.epochs.set(id, epoch)
    return epoch
  }

  private update(change: Partial<ThreadsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change }
    for (const listener of this.listeners) listener()
  }
}

/**
 * @param failure - why a read failed.
 * @returns whether the thread or agent does not exist any more.
 */
export const isGone = ({ code }: Failure): boolean => code === 'THREAD_NOT_FOUND' || code === 'AGENT_NOT_FOUND'

/**
 * @param threadId - the thread.
 * @returns key of the draft that stands for closing or reopening it.
 */
export const stateKey = (threadId: string): string => `state:${threadId}`

/**
 * Read one part of the state; the component renders again only when this part changes.
 * @param store - the store of the plugin.
 * @param select - returns a part by reference, never a new object.
 * @returns the part.
 */
export function useThreads<T>(store: ThreadsStore, select: (state: ThreadsSnapshot) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.getSnapshot()))
}

/**
 * Keep the scroll position of one list, also while its surface is not mounted.
 * @param store - the store of the plugin.
 * @param key - surface and list.
 * @returns the props of the scrolling element.
 */
export function useKeptScroll<E extends HTMLElement>(store: ThreadsStore, key: string): {
  readonly ref: RefObject<E | null>
  readonly onScroll: (event: UIEvent<E>) => void
} {
  const ref = useRef<E>(null)
  useLayoutEffect(() => {
    if (ref.current !== null) ref.current.scrollTop = store.scroll.get(key) ?? 0
  }, [store, key])
  return { ref, onScroll: (event) => { store.scroll.set(key, event.currentTarget.scrollTop) } }
}
