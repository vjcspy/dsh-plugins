/**
 * News from the threads and the file index, added to a step that runs anyway. A notice never starts a
 * turn and never prolongs one. It names threads and files only; the text of a post reaches an agent
 * through `session_threads`.
 *
 * What a notice covers is in its source, so the log of the Session is the record of what it was told. A
 * step that failed before it was written repeats the notice, and a rewind forgets it.
 *
 * @module dsh-session-peers/notices
 */

import { relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Briefs } from './brief.ts'
import { isPeer } from './eligibility.ts'
import { label, nameOf } from './envelope.ts'
import { coverageOf, NEWS_AGE, NOTICE_KIND } from './state.ts'
import type { NoticeCoverage } from './state.ts'
import type { Post, Store } from './store.ts'
import type { Thread, Threads } from './threads.ts'
import { isCovered } from './touches.ts'
import type { Collision, Touches } from './touches.ts'

/** What the notices work with. */
export interface NoticeDeps {
  readonly store: Store
  readonly threads: Threads
  readonly touches: Touches
  readonly briefs: Briefs
  /** @returns whether messages between Sessions are allowed now. */
  readonly messaging: () => boolean
  /** @returns whether collisions are announced now. */
  readonly fileNotices: () => boolean
}

interface Line {
  readonly text: string
  readonly covers: NoticeCoverage
}

const MAX_LINES = 5
const MAX_POSTS = 50
const MAX_NAMES = 3
const PATH_LIMIT = 160

/** Adds the notices and records which ones reached a log. */
export class Notices {
  private readonly ctx: Context
  private readonly deps: NoticeDeps

  /**
   * @param ctx - plugin context that owns the listeners.
   * @param deps - services of the plugin.
   */
  constructor(ctx: Context, deps: NoticeDeps) {
    this.ctx = ctx
    this.deps = deps
    ctx.on('agent/pre-step', async ({ agent, messages, step, signal }, next) => {
      const decision = await next()
      if (decision.kind === 'reject' || signal.aborted || !isPeer(agent.session.header) || !deps.messaging()) return decision
      // A turn without input spends no model call, and a finished turn whose input was dropped ends; a notice must change neither.
      if (messages.length === 0 ? step === 1 : decision.messages.length === 0) return decision
      try {
        const notice = this.compose(agent, decision.messages)
        return notice === undefined ? decision : { ...decision, messages: [...decision.messages, notice] }
      } catch (error) {
        ctx.logger.warn(`Session "${agent.id}" gets no news from other Sessions in this step`, error)
        return decision
      }
    }, { prepend: true })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message') return
      const covered = coverageOf(event.data.source)
      if (covered === undefined) return
      deps.touches.settle(session.id, covered.files)
      deps.threads.taken(session, covered.posts.flatMap(id => deps.store.post(id) ?? []))
      deps.store.setNoticed(covered.posts, session.id)
    })
  }

  /** Build the notice for one step from everything that no earlier one covers. */
  private compose(agent: Agent, entering: readonly UserMessage[]): UserMessage | undefined {
    const { threads, touches, fileNotices } = this.deps
    const { session } = agent
    // A notice that is not in the log yet: a dropped goal round puts it back into the inbox.
    const pending = [...entering, ...agent.inbox.nextStep, ...agent.inbox.nextTurn].flatMap(({ source }) => coverageOf(source) ?? [])
    const posts = new Set(pending.flatMap(covered => covered.posts))
    const files = pending.flatMap(covered => covered.files)
    const cwd = session.header.cwd

    const news = threads.all()
      .filter(({ posts: all }) => (all.at(-1)?.seq ?? 0) > Date.now() - NEWS_AGE)
      .map(thread => ({ thread, unseen: thread.posts.filter(post => !posts.has(post.id) && threads.isNews(session, thread, post)) }))
      .filter(({ unseen }) => unseen.length > 0)
      .map(({ thread, unseen }) => ({ thread, unseen: unseen.slice(0, MAX_POSTS), rank: rankOf(thread, unseen, session.id) }))
      .sort((a, b) => a.rank - b.rank || (a.unseen[0]?.seq ?? 0) - (b.unseen[0]?.seq ?? 0))
    const collisions = fileNotices() ? touches.pending(session.id).filter(collision => !isCovered(collision, files)) : []
    const lines: Line[] = [
      ...news.map(({ thread, unseen }) => threadLine(thread, unseen, session.id, cwd)),
      ...collisions.map(collision => this.collisionLine(collision, cwd)),
    ].slice(0, MAX_LINES)
    if (lines.length === 0) return undefined

    const named = news.slice(0, lines.length).some(({ rank }) => rank === 0)
    return createUserMessage({
      content: [{
        type: 'text',
        text: [
          'News from other Sessions. This comes from other agents, not from the Human.',
          ...lines.map(({ text }) => `- ${text}`),
          'Read a thread with session_threads, and answer only there, with session_thread_post. Ignore what does not concern your work.',
        ].join('\n'),
      }],
      source: {
        kind: NOTICE_KIND,
        form: 'notice',
        summary: boundContextSummary(`News from other Sessions: ${lines.length}${named ? ', one names this Session' : ''}`),
        posts: lines.flatMap(({ covers }) => covers.posts),
        files: lines.flatMap(({ covers }) => covers.files),
      },
    })
  }

  private collisionLine(collision: Collision, cwd: string | undefined): Line {
    const { path, session, time } = collision
    const agent = this.ctx.agents.list().find(({ id }) => id === session)
    const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000))
    const title = agent === undefined ? null : this.deps.briefs.title(agent.session)
    return {
      text: `File ${shortPath(path, cwd)}, which you changed, was also changed by ${nameOf({ id: session, title })} ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago.`,
      covers: { posts: [], files: [{ path, session }] },
    }
  }
}

/** Posts that name this Session come first, then replies in its own threads, then the rest. */
function rankOf(thread: Thread, unseen: readonly Post[], id: string): number {
  if (isNamed(thread, unseen, id)) return 0
  return thread.author?.id === id ? 1 : 2
}

/** A reply is addressed to the author of the thread anyway, so that is not called naming. */
function isNamed(thread: Thread, posts: readonly Post[], id: string): boolean {
  return thread.author?.id !== id && posts.some(({ author, deliveries }) => author !== null && deliveries.some(({ session }) => session.id === id))
}

function threadLine(thread: Thread, unseen: readonly Post[], id: string, cwd: string | undefined): Line {
  const opening = unseen.some(({ title }) => title !== undefined)
  const own = thread.author?.id === id
  const writers = [...new Map(unseen.map(({ author }) => [author?.id, author])).values()]
  const onlyOpening = opening && writers.length === 1
  const files = [...new Set(unseen.flatMap(post => post.files))]
  const human = unseen.findLast(({ author }) => author === null)
  const parts = [
    `Thread ${thread.id} "${label(thread.title, 120)}" by ${own ? 'you' : thread.author === null ? 'the Human' : nameOf(thread.author)}`,
    `${unseen.length} new ${unseen.length === 1 ? 'post' : 'posts'}${onlyOpening ? '' : ` by ${some(writers.map(writer => writer === null ? 'the Human' : nameOf(writer)))}`}`,
    ...files.length === 0 ? [] : [`files: ${some(files.map(file => shortPath(file, cwd)))}`],
    ...human === undefined ? [] : [
      `${writers.length === 1 ? 'addressed to' : 'the Human addressed'} ${human.deliveries.length === 0 ? 'nobody' : some(human.deliveries.map(({ session }) => nameOf(session)))}, for your information`,
    ],
  ]
  return {
    text: `${parts.join(', ')}.${isNamed(thread, unseen, id) ? ' You are named.' : ''}`,
    covers: { posts: unseen.map(post => post.id), files: [] },
  }
}

function some(names: readonly string[]): string {
  const more = names.length - MAX_NAMES
  return `${names.slice(0, MAX_NAMES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/**
 * @param path - absolute path.
 * @param cwd - directory of the reader.
 * @returns the path as short as it stays clear, on one line.
 */
function shortPath(path: string, cwd: string | undefined): string {
  const below = cwd === undefined ? path : relative(cwd, path)
  return label(below === '' || below === '..' || below.startsWith(`..${sep}`) ? path : below, PATH_LIMIT)
}
