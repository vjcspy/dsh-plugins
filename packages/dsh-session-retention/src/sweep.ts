/**
 * The engine: preview, one run at a time, one chat after the other.
 *
 * A chat is deleted in this order: write a note, lock every member, see that no file changed, then ask
 * the registry to take the chat out of the archive. The registry waits for the listener of
 * `workspace/session-unarchiving` inside its write queue, so while that listener decides and deletes, no
 * pin, restore or archive can be accepted. The listener always ends with a throw, so core writes nothing.
 *
 * An event carries only an id, and the Human's own archive and restore raise the same events. The plugin
 * therefore makes its calls inside an `AsyncLocalStorage` context, which the queue of the registry keeps.
 * The listeners run inside that queue: they must never wait for a change of the registry.
 *
 * @module dsh-session-retention/sweep
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionDeletionReservation } from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-workspace'
import { DAY, chatsOf, dueAction, presenceOf, readLog, signatureOf } from './chats.ts'
import type { Chat, Member } from './chats.ts'
import type { Records } from './marks.ts'
import { leaveRegistry, messageOf, settle } from './settle.ts'
import type { Settled, SettleDeps } from './settle.ts'
import type { KeptReason, Preview, Progress, RunReport, Settings } from './types.ts'

/** How long a preview can be confirmed. */
const PREVIEW_TTL = 10 * 60_000
/** Pause after each deleted chat, so that the host stays quick. */
const PAUSE = 100
/** Titles in a preview. */
const TITLES = 10

/** Another preview or run is active. */
export class SweepBusyError extends Error {
  constructor() {
    super('another clean-up is already running')
    this.name = 'SweepBusyError'
  }
}

/** The review is unknown, too old, already used, or was made with other settings. */
export class PreviewExpiredError extends Error {
  constructor() {
    super('the preview expired, was already used, or the settings changed')
    this.name = 'PreviewExpiredError'
  }
}

/** The answer "no" for one chat; not a failure. */
class Kept extends Error {
  readonly reason: KeptReason

  constructor(reason: KeptReason) {
    super(`the chat is kept: ${reason}`)
    this.reason = reason
  }
}

/** Thrown at the end of every deletion, so that the registry writes nothing. */
class DeletionSignal extends Error {}

interface ArchiveCall {
  readonly kind: 'archive'
  readonly chat: Chat
  /** Part of a deletion: not recorded as an archiving. */
  readonly quiet: boolean
  /** Core has archived the chat in this call. */
  written: boolean
}

interface DeleteCall {
  readonly kind: 'delete'
  readonly chat: Chat
  /** The chat itself first. */
  readonly locks: { readonly id: SessionId; readonly directory: string; readonly reservation: SessionDeletionReservation }[]
  /** The listener has run. Otherwise the chat had left the archive before. */
  asked: boolean
  /** The answer was yes. */
  started: boolean
  failure?: unknown
}

/** A call of the registry made by the plugin itself. */
type OwnCall = ArchiveCall | DeleteCall | { readonly kind: 'take-back'; readonly chat: Chat } | { readonly kind: 'settle' }

interface OwnContext {
  readonly id: SessionId
  readonly call: OwnCall
  /** Work that a listener starts inherits the context; it must not count as the plugin's own call later. */
  open: boolean
}

interface Found {
  readonly chat: Chat
  readonly action?: 'archive' | 'delete'
  readonly kept?: KeptReason
}

interface Scan {
  readonly now: number
  readonly found: ReadonlyMap<SessionId, Found>
  readonly chats: number
  readonly missing: number
}

interface Review {
  readonly id: string
  readonly expiresAt: number
  readonly settings: string
  readonly first: boolean
  readonly chats: ReadonlyMap<SessionId, { readonly action: 'archive' | 'delete'; readonly signature: string }>
}

/** Archives and deletes idle chats. */
export class RetentionSweep {
  /** The last run since the start of the host. */
  lastRun: RunReport | null = null
  /** The current run. */
  running: Progress | null = null

  private readonly ctx: Context
  private readonly records: Records
  private readonly settings: () => Settings
  private readonly own = new AsyncLocalStorage<OwnContext>()
  /** Every Session that this process has deleted, with its directory. */
  private readonly gone = new Map<SessionId, string>()
  /** Why a note is still open. */
  private readonly problems = new Map<SessionId, string>()
  private review: Review | undefined
  private busy = false
  private current: SessionId | undefined

  /**
   * @param ctx - plugin context. Its fiber waits for a running clean-up before it removes the listeners.
   * @param records - durable records.
   * @param settings - live settings.
   */
  constructor(ctx: Context, records: Records, settings: () => Settings) {
    this.ctx = ctx
    this.records = records
    this.settings = settings

    // First in the chain, so that no other listener can answer before the look at the pins.
    ctx.on('workspace/session-activity', async ({ sessionId }, next) => {
      const call = this.ownCall(sessionId)?.call
      if (call?.kind === 'archive') {
        if (this.isPinned(call.chat)) throw new Kept('pinned')
        if (!this.hasSameMarks(call.chat)) throw new Kept('changed')
      }
      return await next()
    }, { prepend: true })

    ctx.on('workspace/session-archived', async ({ sessionId }) => {
      const call = this.ownCall(sessionId)?.call
      if (call?.kind === 'archive') {
        call.written = true
        if (call.quiet) return
      }
      await records.setMark(sessionId, 'archived')
    })

    ctx.on('workspace/session-unarchiving', async ({ sessionId }) => {
      const context = this.ownCall(sessionId)
      if (context === undefined) {
        if (this.gone.has(sessionId)) throw new Error(`the chat ${sessionId} was deleted by the clean-up`)
        await records.setMark(sessionId, 'restored')
        return
      }
      const { call } = context
      if (call.kind === 'delete') {
        context.open = false
        call.asked = true
        try {
          await this.decideAndDelete(call)
        } catch (error) {
          call.failure = error
        }
        throw new DeletionSignal('the clean-up has finished with this chat')
      }
      // The Human has archived the chat himself in the meantime, so it stays there.
      if (call.kind === 'take-back' && !this.hasSameMarks(call.chat)) throw new Kept('changed')
    })
  }

  /** @returns the deletions that are not settled, without the one that is running. */
  pending(): { chats: number; reason: string | null } {
    const roots = [...this.records.notes().keys()].filter(id => id !== this.current)
    return { chats: roots.length, reason: roots.map(id => this.problems.get(id)).find(reason => reason !== undefined) ?? null }
  }

  /**
   * Read the store and freeze what a confirmation would do. Nothing is archived or deleted.
   * @returns the review.
   * @throws {SweepBusyError} while something else runs.
   */
  preview(): Promise<Preview> {
    return this.exclusive(async (signal) => {
      const first = this.records.confirmedAt === undefined
      const settings = this.settings()
      const { now, found, chats, missing } = await this.scan(settings, first, signal)
      const entries = [...found.values()]
      const archive = entries.filter(({ action }) => action === 'archive').map(({ chat }) => chat)
      const remove = entries.filter(({ action }) => action === 'delete').map(({ chat }) => chat)
      const keptIds = (reason: KeptReason): SessionId[] => entries.filter(({ kept }) => kept === reason).map(({ chat }) => chat.id)
      const review: Review = {
        id: randomUUID(),
        expiresAt: Date.now() + PREVIEW_TTL,
        settings: JSON.stringify(settings),
        first,
        chats: new Map(entries.flatMap(({ chat, action }) => action === undefined ? [] : [[chat.id, { action, signature: signatureOf(chat) }]])),
      }
      this.review = review
      return {
        previewId: review.id,
        expiresAt: review.expiresAt,
        first,
        chats,
        archive: { chats: archive.length, ids: archive.map(({ id }) => id) },
        delete: {
          chats: remove.length,
          sessions: remove.reduce((sum, { members }) => sum + members.length, 0),
          bytes: remove.reduce((sum, { bytes }) => sum + bytes, 0),
          ids: remove.map(({ id }) => id),
          latest: remove.sort((a, b) => b.activeAt - a.activeAt).slice(0, TITLES).map(chat => ({
            id: chat.id, title: this.titleOf(chat), idleDays: Math.floor((now - chat.activeAt) / DAY),
          })),
        },
        kept: {
          pinned: keptIds('pinned'), inUse: keptIds('inUse'), loaded: keptIds('loaded'), waiting: keptIds('waiting'), changed: [],
        },
        missing,
      }
    })
  }

  /**
   * Start the clean-up that a preview showed. The call returns at once.
   * @param previewId - id of the preview; it works once.
   * @throws {SweepBusyError} while something else runs; the preview stays usable.
   * @throws {PreviewExpiredError} when the preview cannot be used any more.
   */
  confirm(previewId: string): void {
    if (this.busy) throw new SweepBusyError()
    const { review } = this
    if (review?.id !== previewId) throw new PreviewExpiredError()
    this.review = undefined
    if (review.expiresAt <= Date.now() || review.settings !== JSON.stringify(this.settings())) throw new PreviewExpiredError()
    this.start(review)
  }

  /** Start a run of the policy, when it is allowed and nothing else runs. The call returns at once. */
  runAutomatically(): void {
    if (!this.busy && this.records.confirmedAt !== undefined && this.settings().autoSweep) this.start(undefined)
  }

  private start(review: Review | undefined): void {
    this.exclusive(signal => this.run(review, signal)).catch((error: unknown) => {
      this.ctx.logger.error(`dsh-session-retention: the run failed: ${messageOf(error)}`)
    })
  }

  /** One preview or run at a time, as a task of the plugin: unloading waits for it. */
  private async exclusive<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.busy) throw new SweepBusyError()
    this.busy = true
    try {
      const { signal } = this.ctx.fiber
      return await this.ctx.fiber.task(() => work(signal))
    } finally {
      this.busy = false
    }
  }

  private async run(review: Review | undefined, signal: AbortSignal): Promise<void> {
    const settings = this.settings()
    const progress: Progress = this.running = { kind: review === undefined ? 'automatic' : 'confirmed', total: null, done: 0 }
    const report: RunReport = {
      kind: progress.kind,
      startedAt: Date.now(),
      finishedAt: 0,
      archived: 0,
      deletedChats: 0,
      deletedSessions: 0,
      deletedBytes: 0,
      kept: { pinned: 0, inUse: 0, loaded: 0, waiting: 0, changed: 0 },
      missing: 0,
      failed: 0,
      reason: null,
      interrupted: false,
      error: null,
    }
    // An automatic run follows the live settings: a change, also switching it off, ends it after the current chat.
    const mayGoOn = (): boolean => !signal.aborted
      && (review !== undefined || JSON.stringify(this.settings()) === JSON.stringify(settings))
    try {
      await this.settleOpenNotes()
      const scan = await this.scan(settings, review?.first === true, signal)
      report.missing = scan.missing
      for (const { kept } of scan.found.values()) if (kept !== undefined) report.kept[kept] += 1
      const due = this.dueChats(scan, review, report)
      progress.total = due.length
      for (const { chat, action } of due) {
        if (!mayGoOn()) {
          report.interrupted = true
          break
        }
        await this.handle(chat, action, review?.first === true, report)
        progress.done += 1
        if (action === 'delete') await delay(PAUSE)
      }
      if (review !== undefined && !report.interrupted) await this.records.confirm()
    } catch (error) {
      if (signal.aborted) report.interrupted = true
      else report.error = messageOf(error)
    } finally {
      report.finishedAt = Date.now()
      this.lastRun = report
      this.running = null
    }
  }

  /** What this run works on: everything that is due, or only what the Human has reviewed and what is still the same. */
  private dueChats(scan: Scan, review: Review | undefined, report: RunReport): { readonly chat: Chat; readonly action: 'archive' | 'delete' }[] {
    const due: { readonly chat: Chat; readonly action: 'archive' | 'delete' }[] = []
    if (review === undefined) {
      for (const { chat, action } of scan.found.values()) if (action !== undefined) due.push({ chat, action })
    } else {
      for (const [id, { action, signature }] of review.chats) {
        const found = scan.found.get(id)
        if (found?.action !== undefined && signatureOf(found.chat) === signature) {
          // Never more than what was reviewed: a chat of the archive group is only archived.
          due.push({ chat: found.chat, action: action === 'delete' ? found.action : 'archive' })
        } else if (found?.kept === undefined) {
          report.kept.changed += 1
        }
      }
    }
    return due.sort((a, b) => a.action === b.action ? a.chat.activeAt - b.chat.activeAt : a.action === 'archive' ? -1 : 1)
  }

  private async scan(settings: Settings, first: boolean, signal: AbortSignal): Promise<Scan> {
    const { ctx, records } = this
    const stored: Omit<Member, 'mark'>[] = []
    let missing = 0
    for (const { header, location } of await ctx.sessionPersistence.list({ signal })) {
      signal.throwIfAborted()
      const log = location === undefined ? undefined : await readLog(location.path)
      if (location !== undefined && log === undefined) missing += 1
      stored.push({ id: header.id, header, ...log === undefined ? {} : { log } })
    }
    // No await from here to the chats: the archive and the records belong to the same moment.
    const now = Date.now()
    const archived = ctx.workspaceRegistry.archivedSessionIds
    const written = records.fit(archived, new Set(stored.map(({ id }) => id)), now)
    const chats = chatsOf(stored.map((session) => {
      const mark = records.mark(session.id)
      return mark === undefined ? session : { ...session, mark }
    }), new Set(archived), now)
    await written
    const found = new Map<SessionId, Found>()
    for (const chat of chats) {
      const action = dueAction(chat, settings, now, first)
      if (action === undefined) continue
      if (this.isPinned(chat)) found.set(chat.id, { chat, kept: 'pinned' })
      else if (await this.hasActivity(chat)) found.set(chat.id, { chat, kept: 'inUse' })
      else if (action === 'waiting') found.set(chat.id, { chat, kept: 'waiting' })
      else if (action === 'delete' && this.isLoaded(chat)) {
        found.set(chat.id, { chat, kept: 'loaded', ...chat.archivedAt === undefined ? { action: 'archive' } : {} })
      } else found.set(chat.id, { chat, action })
    }
    return { now, found, chats: chats.length, missing }
  }

  /** Work on one chat and count the result. Its failure does not end the run. */
  private async handle(chat: Chat, action: 'archive' | 'delete', first: boolean, report: RunReport): Promise<void> {
    try {
      if (action === 'archive') {
        await this.archive(chat)
        report.archived += 1
      } else {
        await this.delete(chat, first, report)
      }
    } catch (error) {
      if (error instanceof Kept) {
        report.kept[error.reason] += 1
        return
      }
      report.failed += 1
      report.reason ??= messageOf(error)
      this.ctx.logger.warn(`dsh-session-retention: ${action} of chat ${chat.id} failed: ${messageOf(error)}`)
    }
  }

  private async archive(chat: Chat): Promise<void> {
    if (this.isPinned(chat)) throw new Kept('pinned')
    if (await this.hasActivity(chat)) throw new Kept('inUse')
    if (!await this.isUnchanged(chat)) throw new Kept('changed')
    if (!await this.callArchive(chat, false)) throw new Kept('changed')
  }

  /** @returns whether this call has archived the chat; `false` when it was in the archive already. */
  private async callArchive(chat: Chat, quiet: boolean): Promise<boolean> {
    const call: ArchiveCall = { kind: 'archive', chat, quiet, written: false }
    try {
      await this.as(chat.id, call, () => this.ctx.workspaceRegistry.archiveSession(chat.id))
    } catch (error) {
      throw error instanceof Error && error.name === 'WorkspaceActiveSessionError' ? new Kept('inUse') : error
    }
    return call.written
  }

  /** Delete one chat. The order of the steps is the safety of this plugin. */
  private async delete(chat: Chat, first: boolean, report: RunReport): Promise<void> {
    const call: DeleteCall = { kind: 'delete', chat, locks: [], asked: false, started: false }
    let archivedHere = false
    let failure: unknown
    this.current = chat.id
    try {
      const note = chat.members.map(({ id, log }) => {
        if (log === undefined) throw new Error(`the Session ${id} has no stored log`)
        return { id, directory: log.directory }
      })
      // Members of an earlier deletion of this chat can still be open.
      const open = (this.records.notes().get(chat.id) ?? []).filter(({ id }) => !chat.members.some(member => member.id === id))
      await this.records.addNote(chat.id, [...note, ...open])
      try {
        if (first && chat.archivedAt === undefined) {
          if (this.isPinned(chat)) throw new Kept('pinned')
          if (await this.hasActivity(chat)) throw new Kept('inUse')
          archivedHere = await this.callArchive(chat, true)
        }
        for (const member of note) {
          call.locks.push({ ...member, reservation: await this.ctx.sessionPersistence.reserveDeletion(member.id) })
        }
        if (!await this.isUnchanged(chat)) throw new Kept('changed')
        await this.as(chat.id, call, () => this.ctx.workspaceRegistry.unarchiveSession(chat.id))
      } catch (error) {
        // After the listener has run, its own answer counts, not the error of the call.
        if (!call.asked) failure = error
      } finally {
        for (const { reservation } of call.locks) {
          await reservation.release().catch((error: unknown) => {
            this.ctx.logger.warn(`dsh-session-retention: giving back a lock of chat ${chat.id} failed: ${messageOf(error)}`)
          })
        }
      }
      failure ??= call.asked ? call.failure : new Kept('changed')
      const settled = await this.settle(chat.id)
      const gone = chat.members.filter(({ id }) => settled.gone.includes(id))
      report.deletedSessions += gone.length
      report.deletedBytes += gone.reduce((sum, { log }) => sum + (log?.bytes ?? 0), 0)
      if (gone.length === chat.members.length) {
        report.deletedChats += 1
        return
      }
      if (archivedHere && !call.started) await this.takeBack(chat)
      if (!(failure instanceof Kept) && !call.started && this.isLoaded(chat)) throw new Kept('loaded')
      throw failure ?? new Error(settled.problem ?? `the chat ${chat.id} was not deleted completely`)
    } finally {
      this.current = undefined
    }
  }

  /**
   * The last look and the deletion, inside the write queue of the registry and under the locks of all
   * members. The checks read memory only, and there is no I/O between them and the first `delete()`.
   */
  private async decideAndDelete(call: DeleteCall): Promise<void> {
    const { chat, locks } = call
    if (await this.hasActivity(chat)) throw new Kept('inUse')
    if (this.isPinned(chat)) throw new Kept('pinned')
    if (this.isLoaded(chat)) throw new Kept('loaded')
    if (!this.hasSameMarks(chat)) throw new Kept('changed')
    call.started = true
    for (const { id, directory, reservation } of locks.toReversed()) {
      let failed = false
      try {
        await reservation.delete()
      } catch (error) {
        failed = true
        call.failure = error
      }
      // An error can also come after the directory is gone.
      if (!failed || await presenceOf(directory) === 'gone') this.announce(id, directory)
      if (failed) return
    }
  }

  /** From now on a restore of this Session is refused, and open browsers drop its row. */
  private announce(id: SessionId, directory: string): void {
    this.gone.set(id, directory)
    try {
      this.ctx.emit('api-session/removed', id)
    } catch (error) {
      this.ctx.logger.warn(`dsh-session-retention: announcing the deletion of ${id} failed: ${messageOf(error)}`)
    }
  }

  /** Undo the archiving of a chat that is kept after all. */
  private async takeBack(chat: Chat): Promise<void> {
    try {
      await this.as(chat.id, { kind: 'take-back', chat }, () => this.ctx.workspaceRegistry.unarchiveSession(chat.id))
    } catch (error) {
      this.ctx.logger.warn(`dsh-session-retention: the kept chat ${chat.id} stays in the archive: ${messageOf(error)}`)
    }
  }

  private get settleDeps(): SettleDeps {
    return {
      ctx: this.ctx,
      records: this.records,
      unarchive: id => this.as(id, { kind: 'settle' }, () => this.ctx.workspaceRegistry.unarchiveSession(id)),
    }
  }

  private async settle(root: SessionId): Promise<Settled> {
    const settled = await settle(this.settleDeps, root, this.records.notes().get(root) ?? [])
    if (settled.problem === undefined) this.problems.delete(root)
    else this.problems.set(root, settled.problem)
    return settled
  }

  /**
   * Finish what earlier runs left open. The registry also keeps the headers of deleted Sessions until the
   * next restart, so it still accepts their ids; those entries are removed again here.
   */
  private async settleOpenNotes(): Promise<void> {
    for (const root of this.records.notes().keys()) await this.settle(root)
    const registry = this.ctx.workspaceRegistry
    for (const [id, directory] of this.gone) {
      if (!registry.pinnedSessionIds.includes(id) && !registry.archivedSessionIds.includes(id) && registry.resolveBySession(id) === undefined) continue
      if (await presenceOf(directory) !== 'gone') continue
      for (const problem of await leaveRegistry(this.settleDeps, [id])) {
        this.ctx.logger.warn(`dsh-session-retention: the registry still names the deleted Session ${id}: ${problem}`)
      }
    }
  }

  /** Make a call of the registry as the plugin itself. */
  private async as(id: SessionId, call: OwnCall, action: () => Promise<void>): Promise<void> {
    const context: OwnContext = { id, call, open: true }
    try {
      await this.own.run(context, action)
    } finally {
      context.open = false
    }
  }

  private ownCall(id: SessionId): OwnContext | undefined {
    const context = this.own.getStore()
    return context?.open === true && context.id === id ? context : undefined
  }

  private isPinned({ members }: Chat): boolean {
    const pinned = this.ctx.workspaceRegistry.pinnedSessionIds
    return members.some(({ id }) => pinned.includes(id))
  }

  private isLoaded({ members }: Chat): boolean {
    return members.some(({ id }) => this.ctx.sessions.get(id) !== undefined || this.ctx.agents.get(id) !== undefined)
  }

  /** Whether nobody archived or restored a member since the scan. */
  private hasSameMarks({ members }: Chat): boolean {
    return members.every(({ id, mark }) => this.records.mark(id) === mark)
  }

  private async hasActivity({ members }: Chat): Promise<boolean> {
    for (const { id } of members) {
      const activity = await this.ctx.waterfall('workspace/session-activity', { sessionId: id }, () => Promise.resolve([]))
      if (activity.length > 0) return true
    }
    return false
  }

  private async isUnchanged({ members }: Chat): Promise<boolean> {
    for (const { log } of members) {
      if (log === undefined || (await readLog(log.path))?.files !== log.files) return false
    }
    return true
  }

  private titleOf({ members }: Chat): string | null {
    const header = members[0]?.header
    if (header === undefined) return null
    return this.ctx.sessionProjections.getProjectionsFromCache(header, ['title'], { acceptLowerFormatVersion: true })?.values.title ?? null
  }
}
