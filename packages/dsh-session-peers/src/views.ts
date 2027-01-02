/**
 * The payloads of the page, composed from the store and from what the host knows about the Sessions.
 *
 * @module dsh-session-peers/views
 */

import { createHash, randomUUID } from 'node:crypto'
import { relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { Briefs } from './brief.ts'
import type { Eligibility } from './eligibility.ts'
import { isOpen, isUsed } from './external.ts'
import type { Used } from './external.ts'
import type { PeerRequests } from './requests.ts'
import { HUMAN, isSettled, keyIdOf } from './store.ts'
import type { DeliveryRecord, Direct, External, Post, Store } from './store.ts'
import type { Thread, Threads } from './threads.ts'
import type { Touches } from './touches.ts'
import type {
  AgentPayload, AgentView, Author, DeliveryState, DeliveryView, ExternalSetting, FileRef, FlowEntry, KeysPayload, KeyView, MessageEntry,
  MessagesPayload, PostView, RequestsPayload, SessionLabel, SharedFileView, ThreadPayload, ThreadsPayload, ThreadView,
} from './types.ts'

const DAY = 86_400_000
const PAGE_SIZE = 200
const LOG_PAGE = 100
const LOG_LIMIT = 1_000
const EXCERPT = 300

/** What the views read. */
export interface ViewDeps {
  readonly store: Store
  readonly threads: Threads
  readonly touches: Touches
  readonly briefs: Briefs
  readonly eligibility: Eligibility
  readonly requests: PeerRequests
  /** @returns the setting `externalMessages` now. */
  readonly setting: () => ExternalSetting
}

/** A stored post with its thread, a stored direct message, or a message from outside. `seq` orders them. */
type Message =
  | { readonly seq: number; readonly thread: Thread; readonly record: Post }
  | { readonly seq: number; readonly thread: null; readonly record: Direct }
  | { readonly seq: number; readonly external: Used }

/** What one delivery shows, of a stored record or of a message from outside. */
type Delivered = Omit<DeliveryRecord, 'state' | 'messageId'> & { readonly state: DeliveryState }

/** The states of a message from outside, in the words of every other delivery. */
const STATE_OF_EXTERNAL: Readonly<Record<Used['message']['state'], DeliveryState>> = {
  waiting: 'waits_for_run', handed_over: 'queued', asks: 'awaiting_human', failed: 'failed', in_log: 'in_log', rejected: 'rejected',
  undecided: 'expired', gone: 'failed',
}

/** The delivery of a message from outside. Its request in the popup has the id of its record. */
function deliveryOf({ id, session, message }: Used): Delivered {
  const state = STATE_OF_EXTERNAL[message.state]
  return {
    session, state, woke: state === 'queued' || state === 'in_log',
    ...message.state === 'asks' || message.state === 'failed' ? { requestId: id } : {},
    ...message.state === 'gone'
      ? { problem: { code: 'TARGET_GONE', message: 'The Session was deleted before its agent got the message.' } }
      : message.problem === undefined ? {} : { problem: message.problem },
  }
}

/** The Sessions of one answer: current titles, and the directories that make paths short. */
class Directory {
  /** Agents by Session id. */
  readonly agents: ReadonlyMap<string, AgentView>
  private readonly roots: readonly string[]

  constructor(agents: readonly AgentView[]) {
    this.agents = new Map(agents.map(agent => [agent.id, agent]))
    this.roots = [...new Set(agents.flatMap(({ cwd }) => cwd ?? []))].sort((a, b) => b.length - a.length)
  }

  label({ id, title }: SessionLabel): SessionLabel {
    return { id, title: this.agents.get(id)?.title ?? title }
  }

  author(author: Post['author']): Author {
    return author === null ? { kind: 'human' } : { kind: 'agent', ...this.label(author) }
  }

  file(path: string): FileRef {
    const root = this.roots.find(cwd => path.startsWith(cwd.endsWith(sep) ? cwd : `${cwd}${sep}`))
    return { path, label: root === undefined ? path : relative(root, path) }
  }

  delivery({ session, state, woke, requestId, problem }: Delivered): DeliveryView {
    return { session: this.label(session), state, woke, requestId: requestId ?? null, problem: problem ?? null }
  }
}

/** Composes what the routes answer. */
export class Views {
  /** Part of every revision, because the counter of the store starts again with the host. */
  private readonly boot = randomUUID()
  /** Headers of Sessions that were not loaded when they were needed; `null` for one that is gone. */
  private readonly headers = new Map<string, SessionHeader | null>()
  private readonly ctx: Context
  private readonly deps: ViewDeps

  /**
   * @param ctx - plugin context.
   * @param deps - services of the plugin.
   */
  constructor(ctx: Context, deps: ViewDeps) {
    this.ctx = ctx
    this.deps = deps
  }

  /**
   * @param signal - cancellation of the lookup of stored Sessions.
   * @returns the whole page except the posts, with its revision.
   */
  async overview(signal: AbortSignal): Promise<Extract<ThreadsPayload, { unchanged: false }>> {
    const directory = await this.directory(signal)
    const threads = this.deps.threads.all().map(thread => this.thread(thread, directory)).sort((a, b) => b.lastActivity - a.lastActivity)
    const files: SharedFileView[] = [...this.deps.touches.shared(Date.now() - DAY)].map(([path, writers]) => ({
      ...directory.file(path),
      lastChange: writers[0]?.time ?? 0,
      writers: writers.map(({ session, time, operation }) => ({ session: directory.label({ id: session, title: null }), time, operation })),
    })).sort((a, b) => b.lastChange - a.lastChange)
    const payload = { unchanged: false as const, threads, agents: [...directory.agents.values()], files }
    const revision = createHash('sha256')
      .update(`${this.boot} ${this.deps.store.version} ${JSON.stringify(payload)}`).digest('base64url').slice(0, 16)
    return { ...payload, revision }
  }

  /** @returns number of threads with a post that the Human has not seen. */
  unread(): number {
    const marks = this.deps.store.reads(HUMAN)
    return this.deps.threads.all().filter(thread => unseenBy(thread, marks)).length
  }

  /**
   * @param here - public address of the page that asks, when it came through one.
   * @returns the keys for outside tools, newest first, and where a new one can work.
   */
  keys(here: string | null): KeysPayload {
    const { store, briefs, setting } = this.deps
    const { proposed, confirmed } = store.addresses()
    const address = here ?? confirmed.at(-1) ?? proposed
    const messages = new Map<string, Used[]>()
    for (const { external } of this.external()) {
      const id = keyIdOf(external.id)
      const known = messages.get(id)
      if (known === undefined) messages.set(id, [external])
      else known.push(external)
    }
    return {
      allowed: setting(),
      internet: address === undefined ? null : { address, confirmed: confirmed.includes(address) },
      keys: store.externals().filter(({ id }) => keyIdOf(id) === id).sort((a, b) => b.createdAt - a.createdAt).map((key) => {
        const agent = this.ctx.agents.get(brandString<SessionId>(key.session.id))
        return keyView(key, messages.get(key.id) ?? [], agent === undefined ? null : briefs.title(agent.session))
      }),
    }
  }

  /**
   * @param key - a stored key.
   * @returns the key as the page shows it, with the title that was stored with it.
   */
  key(key: External): KeyView {
    return keyView(key, this.deps.store.messagesOf(key.id).filter(isUsed), null)
  }

  /**
   * @param here - public address of the page that asks, when it came through one.
   * @returns what tells the page to read the keys again, and how many wait for a message or with one.
   */
  keyCounters(here: string | null): RequestsPayload['keys'] {
    const payload = this.keys(here)
    return {
      revision: createHash('sha256').update(JSON.stringify(payload)).digest('base64url').slice(0, 16),
      waiting: payload.keys.filter(({ state, waiting }) => state === 'open' || waiting > 0).length,
    }
  }

  /**
   * @param id - thread id.
   * @param before - post id of an older page.
   * @param signal - cancellation of the lookup of stored Sessions.
   * @returns one page of a thread, or what was not found.
   */
  async conversation(id: string, before: string | undefined, signal: AbortSignal): Promise<ThreadPayload | 'no_thread' | 'no_post'> {
    const thread = this.deps.threads.get(id)
    if (thread === undefined) return 'no_thread'
    const end = before === undefined ? thread.posts.length : thread.posts.findIndex(post => post.id === before)
    if (end === -1) return 'no_post'
    const start = Math.max(0, end - PAGE_SIZE)
    const directory = await this.directory(signal)
    return {
      thread: this.thread(thread, directory),
      posts: thread.posts.slice(start, end).map(post => this.post(thread, post, directory)),
      before: start === 0 ? null : thread.posts[start]?.id ?? null,
    }
  }

  /**
   * @param id - Session id.
   * @param signal - cancellation of the lookup of stored Sessions.
   * @returns what an agent sent and received, or `undefined` for a Session that nothing names.
   */
  async agent(id: string, signal: AbortSignal): Promise<AgentPayload | undefined> {
    const directory = await this.directory(signal, id)
    const agent = directory.agents.get(id)
    if (agent === undefined) return undefined
    const { store, threads } = this.deps
    const marks = store.reads(id)
    const messages: Message[] = [
      ...threads.all().flatMap(thread => thread.posts
        .filter(({ author, deliveries, noticed, seq }) => author?.id === id || noticed.includes(id)
          || (marks[thread.id] ?? 0) >= seq || deliveries.some(({ session }) => session.id === id))
        .map(record => ({ seq: record.seq, thread, record }))),
      ...store.directs()
        .filter(({ sender, delivery }) => sender.id === id || delivery.session.id === id)
        .map(record => ({ seq: record.seq, thread: null, record })),
      ...this.external().filter(({ external }) => external.session.id === id),
    ]
    messages.sort((a, b) => b.seq - a.seq)
    const entries = messages.slice(0, PAGE_SIZE).map((message): FlowEntry => {
      const entry = this.entry(message, directory)
      if (entry.author.kind === 'agent' && entry.author.id === id) return { ...entry, direction: 'sent' }
      return { ...entry, direction: 'received', deliveries: entry.deliveries.filter(({ session }) => session.id === id), reached: [] }
    })
    return { agent, entries, more: messages.length > PAGE_SIZE }
  }

  /**
   * @param from - `seq` of the oldest message that is wanted; without it the newest page.
   * @param since - revision that the reader has.
   * @returns the newest messages of all agents and of the Human, with the titles that were stored with them.
   */
  messages(from: number | undefined, since: string | undefined): MessagesPayload {
    const { store, threads } = this.deps
    const revisionFor = (from: number | null | undefined): string => `${this.boot} ${store.messages} ${from}`
    if (since === revisionFor(from)) return { unchanged: true, revision: since }
    const all: Message[] = [
      ...threads.all().flatMap(thread => thread.posts.map(record => ({ seq: record.seq, thread, record }))),
      ...store.directs().map(record => ({ seq: record.seq, thread: null, record })),
      ...this.external(),
    ]
    all.sort((a, b) => b.seq - a.seq)
    const wanted = from === undefined ? 0 : all.filter(({ seq }) => seq >= from).length
    const listed = all.slice(0, Math.min(Math.max(wanted, LOG_PAGE), LOG_LIMIT))
    const first = listed.at(-1)?.seq ?? null
    const isCut = listed.length === LOG_LIMIT
    const directory = new Directory([])
    return {
      unchanged: false,
      revision: revisionFor(first),
      from: first,
      entries: listed.map(message => this.entry(message, directory)),
      older: isCut || listed.length === all.length ? null : all[Math.min(listed.length + LOG_PAGE, all.length) - 1]?.seq ?? null,
      cut: isCut && all.length > LOG_LIMIT,
    }
  }

  /**
   * @param postId - a stored post.
   * @param signal - cancellation of the lookup of stored Sessions.
   * @returns the post with its thread, or `undefined` when the clean-up removed it.
   */
  async single(postId: string, signal: AbortSignal): Promise<{ readonly thread: ThreadView; readonly post: PostView } | undefined> {
    const post = this.deps.store.post(postId)
    const thread = post === undefined ? undefined : this.deps.threads.get(post.thread)
    if (post === undefined || thread === undefined) return undefined
    const directory = await this.directory(signal)
    return { thread: this.thread(thread, directory), post: this.post(thread, post, directory) }
  }

  private thread(thread: Thread, directory: Directory): ThreadView {
    const marks = this.deps.store.reads(HUMAN)
    const last = thread.posts.findLast(({ text }) => text !== '')
    return {
      id: thread.id,
      title: thread.title,
      state: thread.open ? 'open' : 'resolved',
      author: directory.author(thread.author),
      participants: [...new Map(thread.posts.map(({ author }) => [author?.id, author])).values()].map(author => directory.author(author)),
      files: [...new Set(thread.posts.flatMap(({ files }) => files))].map(path => directory.file(path)),
      posts: thread.posts.length,
      unread: thread.posts.filter(({ author, seq }) => author !== null && seq > (marks[thread.id] ?? 0)).length,
      createdAt: thread.posts[0]?.seq ?? 0,
      lastActivity: thread.posts.at(-1)?.seq ?? 0,
      last: {
        author: directory.author(last?.author ?? null),
        text: last === undefined ? '' : last.text.length > EXCERPT ? `${last.text.slice(0, EXCERPT - 1)}…` : last.text,
      },
      awaitingHuman: thread.posts.flatMap(({ deliveries }) => deliveries).filter(({ requestId }) => requestId !== undefined).length,
    }
  }

  private external(): Extract<Message, { external: Used }>[] {
    return this.deps.store.externals().filter(isUsed).map(external => ({ seq: external.message.receivedAt, external }))
  }

  private entry(message: Message, directory: Directory): MessageEntry {
    if ('external' in message) {
      const { id, name, message: { message: { content, source } } } = message.external
      return {
        id, time: message.seq,
        author: { kind: 'external', keyId: id, name, via: source.via },
        text: content[1]?.text ?? '', thread: null, copy: false,
        deliveries: [directory.delivery(deliveryOf(message.external))], audience: null, reached: [], change: null,
      }
    }
    const { thread, record } = message
    const { id, seq, text, copy } = record
    if (thread === null) {
      return {
        id, time: seq, author: directory.author(record.sender), text, thread, copy, deliveries: [directory.delivery(record.delivery)],
        audience: null, reached: [], change: null,
      }
    }
    return {
      id, time: seq, author: directory.author(record.author), text, thread: { id: thread.id, title: thread.title }, copy,
      deliveries: record.deliveries.map(delivery => directory.delivery(delivery)),
      audience: audienceOf(thread, record),
      reached: record.deliveries.length === 0 ? this.inLog(record) : [],
      change: changeOf(thread, record),
    }
  }

  /** Sessions that have a post without being addressed, by a notice or by reading the thread. */
  private inLog(post: Post): string[] {
    const others = new Set([...post.noticed, ...this.deps.store.readersOf(post)])
    for (const { session } of post.deliveries) others.delete(session.id)
    if (post.author !== null) others.delete(post.author.id)
    return [...others]
  }

  private post(thread: Thread, post: Post, directory: Directory): PostView {
    const addressed = new Set(post.deliveries.map(({ session }) => session.id))
    const audience = this.deps.threads.audience(thread, post).filter(({ id }) => !addressed.has(id))
    return {
      id: post.id,
      seq: post.seq,
      time: post.seq,
      author: directory.author(post.author),
      text: post.text,
      copy: post.copy,
      files: post.files.map(path => directory.file(path)),
      change: changeOf(thread, post),
      concerned: post.concerned.map(({ session, path, time }) => ({ session: directory.label(session), file: directory.file(path), time })),
      deliveries: post.deliveries.map(delivery => directory.delivery(delivery)),
      reach: {
        inLog: this.inLog(post),
        nextStep: audience.filter(({ status }) => status === 'running').map(({ id }) => id),
        nextRun: audience.filter(({ status }) => status !== 'running').map(({ id }) => id),
      },
    }
  }

  /** Everybody the page can name: the loaded agents, and every Session that a record or a request names. */
  private async directory(signal: AbortSignal, also?: string): Promise<Directory> {
    const { store, touches, briefs, eligibility, requests } = this.deps
    const loaded = this.ctx.agents.list().filter(agent => eligibility.isLivePeer(agent))
    const agents = loaded.map(agent => briefs.view(agent.session.header, agent))
    const named = new Map<string, string | null>()
    const name = ({ id, title }: SessionLabel): void => { named.set(id, title ?? named.get(id) ?? null) }
    for (const posts of store.allThreads().values()) {
      for (const { author, deliveries, concerned } of posts) {
        if (author !== null) name(author)
        for (const { session } of [...deliveries, ...concerned]) name(session)
      }
    }
    for (const { sender, delivery } of store.directs()) for (const session of [sender, delivery.session]) name(session)
    for (const writers of touches.shared(Date.now() - DAY).values()) for (const { session } of writers) name({ id: session, title: null })
    const waiting = requests.list()
    for (const { sender, target } of waiting.requests) for (const session of [sender, target]) name(session)
    for (const { target } of waiting.confirmations) name(target)
    for (const { session } of store.externals()) name(session)
    if (also !== undefined && !named.has(also)) named.set(also, null)
    for (const { id } of agents) named.delete(id)
    await this.lookUp([...named.keys()], signal)
    for (const [id, title] of named) {
      const agent = this.ctx.agents.list().find(other => other.id === id)
      const header = agent?.session.header ?? this.headers.get(id)
      if (header !== undefined && header !== null) {
        const view = briefs.view(header, agent)
        agents.push({ ...view, title: view.title ?? title })
      } else if (id !== also || title !== null) {
        agents.push({
          id, title, activity: 'not_loaded', step: null, lastActivity: null, goal: null, currentTasks: null, cwd: null, model: null,
          addressable: false, stoppedTurn: 'unknown', queuedInputs: 'unknown',
        })
      }
    }
    return new Directory(agents.sort((a, b) => a.id.localeCompare(b.id)))
  }

  private async lookUp(ids: readonly string[], signal: AbortSignal): Promise<void> {
    const missing = ids.filter(id => !this.headers.has(id)).map(id => brandString<SessionId>(id))
    if (missing.length === 0) return
    const records = await this.ctx.sessionQuery.filterSessions([{ kind: 'id', values: missing }], signal)
    for (const id of missing) this.headers.set(id, records.find(({ header }) => header.id === id)?.header ?? null)
  }
}

function messageView(record: Used): NonNullable<KeyView['message']> {
  const { state, requestId = null } = deliveryOf(record)
  return { id: record.id, state, requestId, seq: record.message.seq ?? null, receivedAt: record.message.receivedAt }
}

/** A key as the page shows it. `title` is the one of its Session now, when that is known. */
function keyView(key: External, messages: readonly Used[], title: string | null): KeyView {
  const { id, name, session, reach, createdBy, createdAt, expiresAt, revokedAt, reusable, message } = key
  const newest = [...messages].sort((a, b) => b.message.receivedAt - a.message.receivedAt)[0]
  return {
    id, name, session: { id: session.id, title: title ?? session.title }, reach, createdBy, createdAt, expiresAt,
    reusable: reusable !== undefined,
    state: message !== undefined ? 'used' : revokedAt !== undefined ? 'revoked' : isOpen(key) ? 'open' : 'expired',
    endedAt: message?.receivedAt ?? revokedAt ?? (isOpen(key) ? null : expiresAt),
    // The counter can have missed one in a crash.
    messages: Math.max(reusable?.received ?? 0, messages.length),
    waiting: messages.filter(({ message }) => !isSettled(message)).length,
    message: newest === undefined ? null : messageView(newest),
  }
}

/** What a post did to the state of its thread. */
function changeOf(thread: Thread, post: Post): PostView['change'] {
  const wasResolved = thread.posts[thread.posts.indexOf(post) - 1]?.resolve === true
  if (post.resolve === wasResolved) return null
  return post.resolve ? 'resolved' : 'reopened'
}

function audienceOf(thread: Thread, { title, author, deliveries }: Post): MessageEntry['audience'] {
  if (title !== undefined) return 'all'
  if (deliveries.length > 0) return null
  return thread.author === null && author !== null ? 'human' : 'thread'
}

function unseenBy(thread: Thread, marks: Readonly<Record<string, number>>): boolean {
  return thread.posts.some(({ author, seq }) => author !== null && seq > (marks[thread.id] ?? 0))
}
