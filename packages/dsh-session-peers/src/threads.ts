/**
 * Threads: posting in them, delivering a post to the Sessions it addresses, and who is still to be told.
 *
 * A post is stored first, with one delivery per addressed Session, and every outcome is written after
 * it. Nothing is ever sent a second time by itself, so an outcome that is missing after a crash stays
 * unknown.
 *
 * @module dsh-session-peers/threads
 */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { Briefs } from './brief.ts'
import { label } from './delivery.ts'
import type { Delivery } from './delivery.ts'
import { PeersError } from './eligibility.ts'
import type { Eligibility } from './eligibility.ts'
import { notSent } from './outbox.ts'
import type { Outbox } from './outbox.ts'
import { isQueued } from './questions.ts'
import type { Questions } from './questions.ts'
import { needsNewLook } from './requests.ts'
import type { PeerRequests } from './requests.ts'
import { NEWS_AGE } from './state.ts'
import type { PeerStates } from './state.ts'
import type { DeliveryRecord, Outcome, Post, Store } from './store.ts'
import { resolveFiles } from './touches.ts'
import type { Touches, Writer } from './touches.ts'
import type { PostBody, SessionLabel } from './types.ts'

/** Limits of one post. */
export const LIMITS = { text: 8_000, title: 120, files: 20, wake: 5, recipients: 20 } as const

const CONCERNED_LIMIT = 5

/** A thread as its posts make it. */
export interface Thread {
  readonly id: string
  readonly title: string
  /** `null` is the Human. */
  readonly author: SessionLabel | null
  readonly open: boolean
  /** Oldest first. */
  readonly posts: readonly Post[]
}

/** What an agent posts. */
export interface PostInput {
  readonly text: string
  readonly thread?: string
  readonly title?: string
  readonly files: readonly string[]
  /** Sessions to address; absent: the author of the thread. */
  readonly wake?: readonly string[]
  readonly resolve: boolean
}

/** Answer to a post of the Human. */
export type HumanPostResult =
  | { readonly status: 'ok'; readonly postId: string; readonly repeated: boolean }
  | { readonly status: 'reused' }

/** What the threads work with. */
export interface ThreadsDeps {
  readonly store: Store
  readonly states: PeerStates
  readonly eligibility: Eligibility
  readonly briefs: Briefs
  readonly delivery: Delivery
  readonly questions: Questions
  readonly requests: PeerRequests
  readonly outbox: Outbox
  readonly touches: Touches
  /** @returns whether agents may post now. */
  readonly messaging: () => boolean
}

/** Posts of agents and of the Human. */
export class Threads {
  private readonly ctx: Context
  private readonly deps: ThreadsDeps
  /** Posts of the Human run one after the other, so that a repeated call finds the first one. */
  private humanQueue: Promise<unknown> = Promise.resolve()

  /**
   * @param ctx - plugin context.
   * @param deps - services of the plugin.
   */
  constructor(ctx: Context, deps: ThreadsDeps) {
    this.ctx = ctx
    this.deps = deps
    // The agent takes no input before this event is over, so a lost post is known before its first step.
    ctx.on('agent/created', ({ agent }) => {
      this.findLost(agent)
      return undefined
    })
    for (const agent of ctx.agents.list()) if (agent.status === 'idle') this.findLost(agent)
  }

  /** @returns all threads, in no particular order. */
  all(): Thread[] {
    return [...this.deps.store.allThreads().keys()].flatMap(id => this.get(id) ?? [])
  }

  /**
   * @param id - thread id.
   * @returns the thread, or `undefined` when it does not exist.
   */
  get(id: string): Thread | undefined {
    const posts = this.deps.store.allThreads().get(id)
    const first = posts?.[0]
    if (posts === undefined || first?.title === undefined) return undefined
    return { id, title: first.title, author: first.author, open: posts.at(-1)?.resolve !== true, posts }
  }

  /**
   * Post for an agent and deliver the post to the Sessions it addresses.
   * @param caller - main agent that posts.
   * @param input - the checked input.
   * @param signal - cancellation until the post is stored.
   * @returns the stored post with the outcome of every delivery.
   * @throws PeersError when the thread or an addressed Session refuses it; nothing is stored then.
   */
  async post(caller: Agent, input: PostInput, signal: AbortSignal): Promise<Post> {
    const { eligibility, briefs, messaging } = this.deps
    if (!messaging()) throw new PeersError('the Human turned messaging between Sessions off', 'MESSAGING_OFF')
    const thread = input.thread === undefined ? undefined : this.require(input.thread)
    const targets: SessionHeader[] = []
    if (input.wake === undefined) targets.push(...await this.authorOf(thread, caller, signal))
    else for (const id of new Set(input.wake.map(id => id.trim()))) targets.push(await eligibility.target(caller, id, signal))
    const { header } = caller.session
    const files = await resolveFiles(header.cwd, input.files)
    signal.throwIfAborted()
    return await this.publish(caller, {
      thread, title: input.title, text: input.text, files, resolve: input.resolve, copy: false,
      author: { id: header.id, title: briefs.title(caller.session) },
    }, targets)
  }

  /**
   * Post the last words of an agent that answered only in its own conversation. A thread that was settled
   * or removed in the meantime gets no copy.
   * @param agent - the agent.
   * @param id - thread id.
   * @param text - its last words.
   * @param silent - wake nobody, because only the Human asked.
   */
  async copy(agent: Agent, id: string, text: string, silent: boolean): Promise<void> {
    const thread = this.get(id)
    if (thread === undefined || !thread.open || (!silent && !this.deps.messaging())) return
    const targets = silent ? [] : await this.authorOf(thread, agent, this.deps.outbox.lifetime)
    await this.publish(agent, {
      thread, text, files: [], resolve: false, copy: true,
      author: { id: agent.session.id, title: this.deps.briefs.title(agent.session) },
    }, targets)
  }

  /**
   * Post for the Human.
   * @param body - the checked body of the route.
   * @returns the stored post; a repeated call gets the first one and sends nothing.
   * @throws PeersError when the thread or a recipient cannot be addressed; nothing is stored then.
   */
  async humanPost(body: PostBody): Promise<HumanPostResult> {
    const run = this.humanQueue.then(() => this.publishHuman(body))
    this.humanQueue = run.catch(() => {})
    return await run
  }

  /**
   * Who wrote one of the files, or a file below it, in the last days.
   * @param files - recorded form of the paths.
   * @param except - the Session that asks.
   * @returns the newest write of each Session, newest first, 5 at most.
   */
  concerned(files: readonly string[], except: string | undefined): Writer[] {
    const newest = new Map<string, Writer>()
    for (const writer of files.flatMap(file => this.deps.touches.writers(file)).sort((a, b) => b.time - a.time)) {
      if (writer.session !== except && !newest.has(writer.session)) newest.set(writer.session, writer)
    }
    return [...newest.values()].slice(0, CONCERNED_LIMIT)
  }

  /**
   * Whether a Session must still be told about a post by a notice.
   * @param session - a loaded Session that takes part.
   * @param thread - the thread.
   * @param post - one of its posts.
   * @returns false for its own post, for one it has, and for one that does not concern it.
   */
  isNews(session: Session, thread: Thread, post: Post): boolean {
    if (post.author?.id === session.id || post.seq <= Date.now() - NEWS_AGE) return false
    const delivery = post.deliveries.find(({ session: { id } }) => id === session.id)
    if (delivery?.state === 'queued' || delivery?.state === 'sending' || this.isKnown(session, post)) return false
    if (delivery !== undefined) return true
    return thread.open && (post.title !== undefined || thread.posts.some(({ author, deliveries }) =>
      author?.id === session.id || deliveries.some(({ session: { id } }) => id === session.id)))
  }

  /**
   * @param thread - the thread.
   * @param post - one of its posts.
   * @returns the loaded agents that a notice will still tell about it.
   */
  audience(thread: Thread, post: Post): Agent[] {
    return this.deps.messaging()
      ? this.ctx.agents.list().filter(agent => this.deps.eligibility.isLivePeer(agent) && this.isNews(agent.session, thread, post))
      : []
  }

  /**
   * @param session - a loaded Session.
   * @param post - a post.
   * @returns whether its log has the post: a notice named it, or the Session read it.
   */
  isKnown(session: Session, post: Post): boolean {
    return this.deps.states.of(session).noticed.includes(post.id)
      || (this.deps.store.reads(session.id)[post.thread] ?? 0) >= post.seq
  }

  /**
   * A running turn of a Session has these posts now. A question among them gets a copy of the last words
   * of this turn when the Session does not post in the thread.
   * @param session - the Session.
   * @param posts - posts of one or more threads.
   */
  taken(session: Session, posts: readonly Post[]): void {
    for (const post of posts) {
      const delivery = post.deliveries.find(({ session: { id } }) => id === session.id)
      if (delivery === undefined) continue
      if (delivery.state === 'waiting_for_step' || delivery.state === 'unknown') void this.deps.store.setDelivery(post.id, session.id, { state: 'in_log' })
      const thread = this.get(post.thread)
      // The Human asks by a message; only one that was lost is found here.
      if (thread === undefined || (post.author === null && delivery.state !== 'unknown') || post.copy
        || (post.author !== null && thread.author?.id === session.id)
        || delivery.state === 'queued' || thread.posts.some(({ author, seq }) => author?.id === session.id && seq > post.seq)) continue
      this.deps.questions.found(session.id, post.id, { askerId: post.author === null ? null : brandString<SessionId>(post.author.id), text: post.text, thread: thread.id })
    }
  }

  /**
   * A stopping host empties the inboxes. A message that is then neither in the log nor in the inbox of its
   * target never arrived: a post becomes news again, a direct message is only marked.
   */
  private findLost(agent: Agent): void {
    const { states, store } = this.deps
    try {
      const { id, session } = agent
      const received = new Set(states.of(session).received.map(message => message.id))
      const isLost = (seq: number, { session: target, state, messageId }: DeliveryRecord): boolean =>
        target.id === id && state === 'queued' && seq > Date.now() - NEWS_AGE
        && messageId !== undefined && !received.has(messageId) && !isQueued(agent, messageId)
      for (const posts of store.allThreads().values()) {
        for (const post of posts) {
          if (post.deliveries.some(delivery => isLost(post.seq, delivery))) void store.setDelivery(post.id, id, { state: 'unknown' })
        }
      }
      for (const direct of store.directs()) if (isLost(direct.seq, direct.delivery)) store.setDirect(direct.id, { state: 'unknown' })
    } catch (error) {
      // A failing listener would keep the Session from loading.
      this.ctx.logger.warn(`lost messages for Session "${agent.id}" were not looked for`, error)
    }
  }

  private require(id: string): Thread {
    const thread = this.get(id.trim())
    if (thread === undefined) throw new PeersError(`thread "${id}" does not exist; session_threads lists the ids`, 'THREAD_NOT_FOUND')
    return thread
  }

  /** The author of a thread as a target, unless it is the Human, the caller, archived or gone. */
  private async authorOf(thread: Thread | undefined, caller: Agent, signal: AbortSignal): Promise<SessionHeader[]> {
    const id = thread?.author?.id
    if (id === undefined || id === caller.id) return []
    try {
      return [await this.deps.eligibility.target(caller, id, signal)]
    } catch (error) {
      if (error instanceof PeersError) return []
      throw error
    }
  }

  /** Store a post and deliver it. Once it is stored, a cancelled tool call no longer stops the deliveries. */
  private async publish(sender: Agent, draft: Draft, targets: readonly SessionHeader[]): Promise<Post> {
    const { store, questions, outbox } = this.deps
    const post = this.build(draft, targets)
    await store.addPost(post)
    questions.answeredIn(sender.session.id, post.thread)
    const thread = this.require(post.thread)
    for (const target of targets) {
      const targetIs = thread.author?.id === target.id ? 'author' : 'named'
      await this.tracked(post, target, async (report) => {
        await outbox.send(sender, target.id, {
          kind: targetIs === 'author' || post.copy ? 'answer' : 'question',
          text: post.text,
          thread: { id: thread.id, title: thread.title, targetIs },
          ...post.copy ? { copyOf: thread.title } : {},
        }, false, outbox.lifetime, { report, known: agent => this.isKnown(agent.session, post) })
      })
    }
    return store.post(post.id) ?? post
  }

  private async publishHuman(body: PostBody): Promise<HumanPostResult> {
    const { store, eligibility } = this.deps
    const hash = createHash('sha256').update(JSON.stringify([
      body.threadId, body.title, body.text, body.files, body.resolve,
      body.to.map(({ sessionId, shown: { stoppedTurn, queuedInputs } }) => [sessionId, stoppedTurn, queuedInputs]),
    ])).digest('hex')
    const known = store.postOfCall(body.clientId)
    if (known !== undefined) {
      return known.call?.hash === hash ? { status: 'ok', postId: known.id, repeated: true } : { status: 'reused' }
    }
    const thread = body.threadId === undefined ? undefined : this.require(body.threadId)
    const targets: SessionHeader[] = []
    for (const { sessionId } of body.to) targets.push(await eligibility.find(sessionId, this.deps.outbox.lifetime))
    const post = this.build({
      thread, title: body.title, text: body.text, files: await resolveFiles(undefined, body.files ?? []),
      resolve: body.resolve === true, copy: false, author: null, call: { id: body.clientId, hash },
    }, targets)
    await store.addPost(post)
    for (const [at, target] of targets.entries()) {
      const shown = body.to[at]?.shown
      if (shown !== undefined) await this.tracked(post, target, report => this.deliverHuman(post, target, shown, report))
    }
    return { status: 'ok', postId: post.id, repeated: false }
  }

  /** Deliver a post of the Human, or ask again when the recipient is not what the composer showed. */
  private async deliverHuman(
    post: Post, target: SessionHeader, shown: PostBody['to'][number]['shown'], report: (outcome: Outcome) => void,
  ): Promise<void> {
    const { eligibility, briefs, delivery, requests, outbox } = this.deps
    if (this.ctx.agents.get(target.id) === undefined) {
      const found = await this.ctx.sessionController.resolveAgent(target.id)
      if ('error' in found) throw found.error
    }
    // From here to `admit` nothing awaits: the checks hold when the message is queued.
    outbox.lifetime.throwIfAborted()
    const agent = this.ctx.agents.get(target.id)
    if (agent === undefined) throw new PeersError('the Session was unloaded again', 'TARGET_UNAVAILABLE')
    eligibility.assertLive(agent)
    const facts = delivery.facts(undefined, target, agent)
    if (needsNewLook(shown, facts)) {
      const { title } = this.require(post.thread)
      requests.confirm({ thread: { id: post.thread, title }, postId: post.id, text: post.text, report }, target, briefs.title(agent.session), facts)
      return
    }
    const { messageId, targetState } = delivery.admit(agent, { thread: post.thread, text: post.text }, true)
    report({ state: 'queued', messageId, woke: targetState === 'idle' })
    await delivery.flush(agent.session)
  }

  /** Run one delivery and wait until its outcome is stored. An error becomes the outcome. */
  private async tracked(post: Post, target: SessionHeader, deliver: (report: (outcome: Outcome) => void) => Promise<void>): Promise<void> {
    const { store, outbox } = this.deps
    const writes: Promise<void>[] = []
    const report = (outcome: Outcome): void => { writes.push(store.setDelivery(post.id, target.id, outcome)) }
    try {
      await deliver(report)
    } catch (error) {
      // After an unload nothing is known: the next start records that.
      if (outbox.lifetime.aborted) return
      this.ctx.logger.warn(`post ${post.id} was not delivered to Session "${target.id}"`, error)
      report(notSent(error))
    }
    await Promise.all(writes)
  }

  private build({ thread, title, ...draft }: Draft, targets: readonly SessionHeader[]): Post {
    const { store, briefs } = this.deps
    const seq = store.nextSeq()
    return {
      ...draft,
      id: `p-${seq}`,
      seq,
      thread: thread?.id ?? `t-${seq.toString(36)}`,
      ...thread === undefined ? { title: label(title ?? 'Untitled', LIMITS.title) } : {},
      concerned: this.concerned(draft.files, draft.author?.id)
        .map(({ session, path, time }) => ({ session: { id: session, title: this.titleOf(session) }, path, time })),
      deliveries: targets.map(target => ({
        session: { id: target.id, title: briefs.title(this.ctx.agents.get(target.id)?.session ?? target) }, state: 'sending', woke: false,
      })),
      noticed: [],
    }
  }

  private titleOf(id: string): string | null {
    const agent = this.ctx.agents.list().find(other => other.id === id)
    return agent === undefined ? null : this.deps.briefs.title(agent.session)
  }
}

/** A post before it has an identity. */
interface Draft extends Pick<Post, 'author' | 'text' | 'files' | 'resolve' | 'copy' | 'call'> {
  readonly thread?: Thread | undefined
  readonly title?: string | undefined
}
