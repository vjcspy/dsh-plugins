/**
 * What the plugin keeps across a restart: the posts of all threads, the direct messages, who read how
 * far, which files a Session wrote, and the keys for outside tools with the messages that came with them.
 *
 * A thread has no record of its own. It is computed from its posts, so that creating, replying,
 * resolving and reopening are one durable write each. Reads come from an index in memory that follows
 * the durable writes.
 *
 * @module dsh-session-peers/store
 */

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { RequestProblem } from './types.ts'

const DAY = 86_400_000
/** How long the write of a file stays known. */
export const TOUCH_AGE = 7 * DAY

/** Reader id of the Human; no Session has it. */
export const HUMAN = 'human'

const label = z.object({ id: z.string(), title: z.string().nullable() })
const problem = z.object({ code: z.string(), message: z.string() })

const deliverySchema = z.object({
  session: label,
  state: z.enum([
    'waiting_for_step', 'sending', 'queued', 'in_log', 'awaiting_human',
    'rejected', 'expired', 'failed', 'not_sent', 'unknown',
  ]),
  woke: z.boolean(),
  messageId: z.string().optional(),
  requestId: z.string().optional(),
  problem: problem.optional(),
})

const postSchema = z.object({
  id: z.string(),
  thread: z.string(),
  /** Order over all threads, and the time of the post as long as the clock did not go backwards. */
  seq: z.number().int(),
  /** `null` is the Human. */
  author: label.nullable(),
  text: z.string(),
  files: z.array(z.string()),
  /** Only on the post that opened the thread. */
  title: z.string().optional(),
  resolve: z.boolean(),
  copy: z.boolean(),
  concerned: z.array(z.object({ session: label, path: z.string(), time: z.number() })),
  /** One per addressed Session; the Sessions never change. */
  deliveries: z.array(deliverySchema),
  /** Sessions with a notice about this post in their log. */
  noticed: z.array(z.string()),
  /** Identity of the call that made a post of the Human, and a hash of what it asked for. */
  call: z.object({ id: z.string(), hash: z.string() }).optional(),
})

const directSchema = z.object({
  id: z.string(),
  seq: z.number().int(),
  sender: label,
  text: z.string(),
  copy: z.boolean(),
  delivery: deliverySchema,
})

const touchSchema = z.object({
  path: z.string(),
  time: z.number(),
  operation: z.enum(['write', 'edit', 'delete', 'move']),
  /** The agent that did it: the Session itself or one of its subagents. */
  agent: z.string(),
})

/** How a message from outside goes on; `external.ts` owns the changes. */
const externalMessageSchema = z.object({
  /** The complete message, made once: every later step uses this one. */
  message: z.object({
    id: z.string(),
    role: z.literal('user'),
    content: z.array(z.object({ type: z.literal('text'), text: z.string() })),
    source: z.object({
      kind: z.literal('external-message'), form: z.literal('relay'), keyId: z.string(), keyName: z.string(),
      via: z.enum(['this_machine', 'internet']),
    }),
  }),
  receivedAt: z.number(),
  state: z.enum(['waiting', 'handed_over', 'asks', 'failed', 'in_log', 'rejected', 'undecided', 'gone']),
  /** Turn of the last Stop when it arrived; absent until the Session was loaded. */
  metStop: z.number().int().nullable().optional(),
  /** The Human accepted it, knowing this last Stop. */
  accepted: z.object({ stop: z.number().int().nullable() }).optional(),
  /** Length of the Session log when the message was handed over. */
  handedOverAt: z.number().int().optional(),
  /** Why and until when it waits for the Human. */
  reason: z.enum(['stopped', 'interrupted', 'unclear']).optional(),
  deadline: z.number().optional(),
  problem: problem.optional(),
  /** Its place in the log of the Session. */
  seq: z.number().int().optional(),
})

const externalSchema = z.object({
  id: z.string(),
  /** SHA-256 of a key for one message, otherwise {@link NO_HASH}. The key itself is never stored. */
  hash: z.string(),
  /** A key for any number of messages: its SHA-256, and how many arrived, because their records go earlier than it can. */
  reusable: z.object({ hash: z.string(), received: z.number().int() }).optional(),
  name: z.string(),
  session: label,
  reach: z.enum(['this_machine', 'internet']),
  /** Public address it works at, only for `internet`. */
  address: z.string().optional(),
  createdBy: z.enum(['human', 'agent']),
  createdAt: z.number(),
  expiresAt: z.number(),
  revokedAt: z.number().optional(),
  message: externalMessageSchema.optional(),
})

const addressesSchema = z.object({
  /** Address of the newest signed-in page that came through a tunnel and is not confirmed. */
  proposed: z.string().optional(),
  /** Confirmed by the Human, the newest one last. Older ones stay, because keys may still name them. */
  confirmed: z.array(z.string()),
})

/** The only key of the table `addresses`. */
const PUBLIC = 'public'

const peersDomain = defineDomain({
  name: 'dsh_session_peers',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  tables: {
    posts: domainTable<string, Post>(postSchema),
    direct: domainTable<string, Direct>(directSchema),
    reads: domainTable<string, Record<string, number>>(z.record(z.string(), z.number())),
    touches: domainTable<string, Touch[]>(z.array(touchSchema)),
    external: domainTable<string, External>(externalSchema),
    addresses: domainTable<string, Addresses>(addressesSchema),
  },
})

/** What happened to a post or message at one addressed Session. */
export type DeliveryRecord = z.infer<typeof deliverySchema>
/** One stored post. */
export type Post = z.infer<typeof postSchema>
/** One stored direct message. */
export type Direct = z.infer<typeof directSchema>
/** One change of a file by a file tool. */
export type Touch = z.infer<typeof touchSchema>
/** A stored key, with its message once it was used; or one message of a reusable key, as a used key of its own. */
export type External = z.infer<typeof externalSchema>
/** The message that came with a key. */
export type ExternalMessage = z.infer<typeof externalMessageSchema>
/**
 * Instead of the SHA-256 of a key, which has 43 characters. A reusable key and its messages have it, because 0.4.1
 * knows only `hash`: it then refuses the key, and does not take it for a key for one message.
 */
export const NO_HASH = 'none'

/**
 * The id alone links a message to its reusable key, because 0.4.1 drops fields that it does not know.
 * @param keyId - id of the key, a UUID.
 * @returns a new id for one of its messages.
 */
export function newMessageId(keyId: string): string {
  return `${keyId}_${randomUUID()}`
}

/**
 * @param id - id of a record.
 * @returns id of the key it belongs to: its own one, except for a message of a reusable key.
 */
export function keyIdOf(id: string): string {
  return id.replace(/_.*$/u, '')
}

/** Public addresses of this host. */
export type Addresses = z.infer<typeof addressesSchema>

/**
 * @param message - a message from outside.
 * @returns whether nothing changes its state any more.
 */
export function isSettled({ state }: ExternalMessage): boolean {
  return state === 'in_log' || state === 'rejected' || state === 'undecided' || state === 'gone'
}

/** A change of a delivery; absent fields are cleared, except `woke` and `messageId`. */
export interface Outcome {
  readonly state: DeliveryRecord['state']
  readonly woke?: boolean
  readonly messageId?: string
  readonly requestId?: string
  readonly problem?: RequestProblem
}

const RESTARTED: RequestProblem = { code: 'HOST_RESTARTED', message: 'The host restarted before the Human decided.' }

function applyOutcome({ session, woke, messageId }: DeliveryRecord, outcome: Outcome): DeliveryRecord {
  return {
    session, state: outcome.state, woke: outcome.woke ?? woke,
    ...(outcome.messageId ?? messageId) === undefined ? {} : { messageId: outcome.messageId ?? messageId },
    ...outcome.requestId === undefined ? {} : { requestId: outcome.requestId },
    ...outcome.problem === undefined ? {} : { problem: outcome.problem },
  }
}

/** What is left of a delivery after a restart: nothing is sent again, and the waiting requests are gone. */
function afterRestart(delivery: DeliveryRecord): DeliveryRecord {
  switch (delivery.state) {
    case 'sending': return applyOutcome(delivery, { state: 'unknown' })
    case 'awaiting_human': return applyOutcome(delivery, { state: 'not_sent', problem: RESTARTED })
    case 'failed': return delivery.requestId === undefined ? delivery : applyOutcome(delivery, { state: 'not_sent', problem: delivery.problem ?? RESTARTED })
    default: return delivery
  }
}

/** Durable records of the plugin. */
export class Store {
  /** Raised by every change, for the revision of the page. */
  version = 0
  /** Raised only by what the log of all messages shows, so not by written files and the read marks of the Human. */
  messages = 0
  private readonly threads = new Map<string, Post[]>()
  private readonly byId = new Map<string, Post>()
  private readonly keys = new Map<string, External>()
  private lastSeq = 0
  private readonly ctx: Context
  private readonly domain: Domain<typeof peersDomain>

  private constructor(ctx: Context, domain: Domain<typeof peersDomain>) {
    this.ctx = ctx
    this.domain = domain
  }

  /**
   * Open the storage, settle what a stopped host left open, and start the daily clean-up.
   * @param ctx - plugin context; its disposal closes the storage.
   * @param retentionDays - live setting: days without activity after which a thread is removed.
   * @returns the ready store.
   */
  static async open(ctx: Context, retentionDays: () => number): Promise<Store> {
    const domain = await ctx.storageDomain.open(peersDomain)
    ctx.effect(() => () => domain.close(), 'dsh-session-peers: storage')
    const store = new Store(ctx, domain)
    await store.recover()
    await store.cleanUp(retentionDays())
    ctx.effect(() => {
      const timer = setInterval(() => { store.contain('clean-up', store.cleanUp(retentionDays())) }, DAY)
      timer.unref()
      return () => { clearInterval(timer) }
    }, 'dsh-session-peers: clean-up')
    return store
  }

  /** @returns the next sequence number, also above stored ones from a clock that was ahead. */
  nextSeq(): number {
    this.lastSeq = Math.max(this.lastSeq + 1, Date.now())
    return this.lastSeq
  }

  /** @returns every thread with its posts, oldest post first. */
  allThreads(): ReadonlyMap<string, readonly Post[]> {
    return this.threads
  }

  /**
   * @param id - post id.
   * @returns the stored post.
   */
  post(id: string): Post | undefined {
    return this.byId.get(id)
  }

  /**
   * @param clientId - identity of a call of the Human.
   * @returns the post this call made.
   */
  postOfCall(clientId: string): Post | undefined {
    for (const post of this.byId.values()) if (post.call?.id === clientId) return post
    return undefined
  }

  /**
   * Store a new post. It is visible once it is durable.
   * @param post - the complete post.
   */
  async addPost(post: Post): Promise<void> {
    await this.domain.table('posts').put(post.id, post)
    this.index(post)
  }

  /**
   * Record what happened at one addressed Session. A failed write is logged: the delivery itself is done.
   * @param postId - the post.
   * @param sessionId - the addressed Session.
   * @param outcome - its new state.
   * @returns when the change is stored.
   */
  setDelivery(postId: string, sessionId: string, outcome: Outcome): Promise<void> {
    return this.changePost(postId, post => ({
      ...post, deliveries: post.deliveries.map(delivery => delivery.session.id === sessionId ? applyOutcome(delivery, outcome) : delivery),
    }))
  }

  /**
   * Record that a Session has a notice about these posts in its log.
   * @param postIds - covered posts.
   * @param sessionId - the Session.
   */
  setNoticed(postIds: readonly string[], sessionId: string): void {
    for (const id of postIds) {
      if (this.byId.get(id)?.noticed.includes(sessionId) !== false) continue
      void this.changePost(id, post => ({
        ...post, noticed: [...new Set([...post.noticed, sessionId])],
      }))
    }
  }

  /** @returns the direct messages, oldest first. */
  directs(): Direct[] {
    return [...this.domain.table('direct').entries()].map(([, direct]) => direct).sort((a, b) => a.seq - b.seq)
  }

  /**
   * Keep a direct message.
   * @param direct - the message without its identity.
   * @returns the function that records each later change of its delivery.
   */
  addDirect(direct: Omit<Direct, 'id' | 'seq'>): (outcome: Outcome) => void {
    const seq = this.nextSeq()
    const id = `d-${seq}`
    this.containDirect(this.domain.table('direct').put(id, { ...direct, id, seq }))
    return (outcome) => { this.setDirect(id, outcome) }
  }

  /**
   * Record what happened to a direct message.
   * @param id - its record.
   * @param outcome - its new state.
   */
  setDirect(id: string, outcome: Outcome): void {
    this.containDirect(this.domain.table('direct').update(id, current => ({
      ...current, delivery: applyOutcome(current.delivery, outcome),
    })))
  }

  /** @returns every key, and the messages of the reusable ones. */
  externals(): External[] {
    return [...this.keys.values()]
  }

  /**
   * @param keyId - id of a key.
   * @returns the stored records with a message that came with it: for a key for one message the key itself.
   */
  messagesOf(keyId: string): External[] {
    return this.externals().filter(({ id, message }) => message !== undefined && keyIdOf(id) === keyId)
  }

  /**
   * @param id - id of a key or of a message.
   * @returns the stored record.
   */
  external(id: string): External | undefined {
    return this.keys.get(id)
  }

  /**
   * Store a key or a change of it. It is visible at once, and taken back when the write fails.
   * @param key - the complete record.
   * @returns when it is durable; rejects when it is not.
   */
  async saveExternal(key: External): Promise<void> {
    const before = this.keys.get(key.id)
    this.indexKey(key)
    try {
      await this.domain.table('external').put(key.id, key)
    } catch (error) {
      if (this.keys.get(key.id) === key) {
        if (before === undefined) this.keys.delete(key.id)
        else this.indexKey(before)
      }
      throw error
    }
  }

  /**
   * Store a change that is already true, so it stays in memory when the write fails.
   * @param key - the complete record.
   */
  keepExternal(key: External): void {
    this.indexKey(key)
    this.contain('key for an outside tool', this.domain.table('external').put(key.id, key))
  }

  /** @returns the public addresses. */
  addresses(): Addresses {
    return this.domain.table('addresses').get(PUBLIC) ?? { confirmed: [] }
  }

  /**
   * Remember the address of a signed-in page as a proposal.
   * @param address - origin of the page.
   */
  proposeAddress(address: string): void {
    const { proposed, confirmed } = this.addresses()
    if (proposed !== address && !confirmed.includes(address)) {
      this.contain('public address', this.domain.table('addresses').put(PUBLIC, { confirmed, proposed: address }))
    }
  }

  /**
   * Open the public way at an address. The caller has the decision of the Human.
   * @param address - origin of the public page.
   * @returns when it is durable.
   */
  async confirmAddress(address: string): Promise<void> {
    const { proposed, confirmed } = this.addresses()
    if (confirmed.at(-1) === address) return
    await this.domain.table('addresses').put(PUBLIC, {
      confirmed: [...confirmed.filter(other => other !== address), address],
      ...proposed === undefined || proposed === address ? {} : { proposed },
    })
  }

  /**
   * @param reader - Session id or {@link HUMAN}.
   * @returns the newest `seq` it read, per thread.
   */
  reads(reader: string): Readonly<Record<string, number>> {
    return this.domain.table('reads').get(reader) ?? {}
  }

  /**
   * @param post - a stored post.
   * @returns Sessions that got it from `session_threads`.
   */
  readersOf({ thread, seq }: Post): string[] {
    return [...this.domain.table('reads').entries()].flatMap(([reader, marks]) =>
      reader !== HUMAN && (marks[thread] ?? 0) >= seq ? [reader] : [])
  }

  /**
   * Move a read mark forward.
   * @param reader - Session id or {@link HUMAN}.
   * @param thread - thread id.
   * @param seq - newest post it has read.
   * @returns when the mark is stored.
   */
  async markRead(reader: string, thread: string, seq: number): Promise<void> {
    if ((this.reads(reader)[thread] ?? 0) >= seq) return
    const table = this.domain.table('reads')
    if (table.get(reader) === undefined) await table.put(reader, {})
    await table.update(reader, marks => ({ ...marks, [thread]: Math.max(marks[thread] ?? 0, seq) }))
    this.version++
    if (reader !== HUMAN) this.messages++
  }

  /** @returns the written files of every Session, newest first. */
  touches(): Map<string, readonly Touch[]> {
    return new Map(this.domain.table('touches').entries())
  }

  /**
   * Replace the written files of one Session.
   * @param sessionId - root Session.
   * @param touches - its files, newest first.
   */
  async setTouches(sessionId: string, touches: readonly Touch[]): Promise<void> {
    await this.domain.table('touches').put(sessionId, [...touches])
    this.version++
  }

  /**
   * Log the failure of a write that nothing waits for.
   * @param what - what was written.
   * @param write - the running write.
   */
  contain(what: string, write: Promise<unknown>): void {
    write.then(() => { this.version++ }, (error: unknown) => { this.ctx.logger.warn(`dsh-session-peers: storing a ${what} failed`, error) })
  }

  private containDirect(write: Promise<unknown>): void {
    this.contain('direct message', write.then(() => { this.messages++ }))
  }

  private async changePost(id: string, change: (post: Post) => Post): Promise<void> {
    const post = this.byId.get(id)
    if (post === undefined) return
    // At once in memory: the message is already on its way, and the next step must not announce the post again.
    this.index(change(post))
    try {
      await this.domain.table('posts').update(id, change)
    } catch (error) {
      this.ctx.logger.warn(`dsh-session-peers: the state of post ${id} was not stored`, error)
    }
  }

  private index(post: Post): void {
    const posts = this.threads.get(post.thread) ?? []
    const at = posts.findIndex(({ id }) => id === post.id)
    if (at === -1) posts.push(post)
    else posts[at] = post
    this.threads.set(post.thread, posts.sort((a, b) => a.seq - b.seq))
    this.byId.set(post.id, post)
    this.version++
    this.messages++
  }

  private indexKey(key: External): void {
    this.keys.set(key.id, key)
    this.version++
    this.messages++
  }

  private async recover(): Promise<void> {
    for (const [, key] of this.domain.table('external').entries()) this.indexKey(key)
    const posts = this.domain.table('posts')
    const direct = this.domain.table('direct')
    for (const [id, post] of posts.entries()) {
      const deliveries = post.deliveries.map(afterRestart)
      const changed = deliveries.some((delivery, at) => delivery !== post.deliveries[at])
      this.index(changed ? await posts.update(id, current => ({ ...current, deliveries })) : post)
      this.lastSeq = Math.max(this.lastSeq, post.seq)
    }
    for (const [id, message] of direct.entries()) {
      const delivery = afterRestart(message.delivery)
      if (delivery !== message.delivery) await direct.update(id, current => ({ ...current, delivery }))
      this.lastSeq = Math.max(this.lastSeq, message.seq)
    }
  }

  private async cleanUp(days: number): Promise<void> {
    const limit = Date.now() - days * DAY
    const gone = new Set<string>()
    for (const [thread, posts] of this.threads) {
      // A thread without its opening post has no title; the record was damaged or removed by hand.
      if (posts[0]?.title !== undefined && (posts.at(-1)?.seq ?? 0) >= limit) continue
      await this.domain.table('posts').deleteMany(posts.map(({ id }) => id))
      for (const { id } of posts) this.byId.delete(id)
      this.threads.delete(thread)
      gone.add(thread)
    }
    for (const [reader, marks] of this.domain.table('reads').entries()) {
      const kept = Object.entries(marks).filter(([thread]) => !gone.has(thread))
      if (kept.length < Object.keys(marks).length) await this.domain.table('reads').put(reader, Object.fromEntries(kept))
    }
    const old = [...this.domain.table('direct').entries()].filter(([, { seq }]) => seq < limit)
    await this.domain.table('direct').deleteMany(old.map(([id]) => id))
    const isOld = ({ message }: External): boolean => message !== undefined && isSettled(message) && message.receivedAt < limit
    // The page shows a message of a reusable key at its key, so the key stays as long as one of them.
    const withMessage = new Set(this.externals().filter(record => record.message !== undefined && !isOld(record)).map(({ id }) => keyIdOf(id)))
    const ended = this.externals().filter(record => isOld(record)
      || (record.message === undefined && (record.revokedAt ?? record.expiresAt) < Date.now() - DAY && !withMessage.has(record.id))).map(({ id }) => id)
    await this.domain.table('external').deleteMany(ended)
    for (const id of ended) this.keys.delete(id)
    for (const [id, touches] of this.domain.table('touches').entries()) {
      const kept = touches.filter(({ time }) => time >= Date.now() - TOUCH_AGE)
      if (kept.length === 0) await this.domain.table('touches').delete(id)
      else if (kept.length < touches.length) await this.domain.table('touches').put(id, kept)
    }
    this.version++
    this.messages++
  }
}
