/**
 * What the plugin keeps across a restart: when a chat entered or left the archive, which deletions
 * are not settled yet, and the one confirmation of the Human.
 *
 * Reads come from memory. A write that fails is logged and never rejects the archive or the restore
 * that caused it: after a restart the missing record does not fit to core, and the days start again.
 *
 * @module dsh-session-retention/marks
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

const markSchema = z.object({ state: z.enum(['archived', 'restored']), at: z.number() })
const noteSchema = z.array(z.object({ id: z.string(), directory: z.string() }))

const retentionDomain = defineDomain({
  name: 'dsh_session_retention',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  global: { schema: z.object({ confirmedAt: z.number().optional() }), initial: {} as { confirmedAt?: number | undefined } },
  tables: {
    marks: domainTable<SessionId, Mark>(markSchema),
    deleting: domainTable<SessionId, Note>(noteSchema),
  },
})

/** The last change of the archive state of one Session, and its time. Compared by identity. */
export type Mark = z.infer<typeof markSchema>
/** The members of a chat whose deletion is not settled, with the directory of each one. */
export type Note = z.infer<typeof noteSchema>

/** Durable records of the plugin. */
export class Records {
  private readonly ctx: Context
  private readonly domain: Domain<typeof retentionDomain>
  private readonly marks: Map<SessionId, Mark>

  private constructor(ctx: Context, domain: Domain<typeof retentionDomain>) {
    this.ctx = ctx
    this.domain = domain
    this.marks = new Map(domain.table('marks').entries())
  }

  /**
   * @param ctx - plugin context; its disposal closes the storage.
   * @returns the ready records.
   */
  static async open(ctx: Context): Promise<Records> {
    const domain = await ctx.storageDomain.open(retentionDomain)
    ctx.effect(() => () => domain.close(), 'dsh-session-retention: storage')
    return new Records(ctx, domain)
  }

  /** @returns when the first clean-up was worked through, or `undefined` while nothing may run on its own. */
  get confirmedAt(): number | undefined {
    return this.domain.global.get().confirmedAt
  }

  /** Allow the automatic runs. */
  async confirm(): Promise<void> {
    if (this.confirmedAt === undefined) await this.domain.global.set({ confirmedAt: Date.now() })
  }

  /**
   * @param id - Session id.
   * @returns its record object; every later change of the archive state is another object.
   */
  mark(id: SessionId): Mark | undefined {
    return this.marks.get(id)
  }

  /**
   * Record a change of the archive state, first in memory, then on disk.
   * @param id - Session id.
   * @param state - its new state.
   * @param at - time of the change.
   * @returns when the write has ended; never rejects.
   */
  setMark(id: SessionId, state: Mark['state'], at = Date.now()): Promise<void> {
    const mark = { state, at }
    this.marks.set(id, mark)
    return this.contain(`archive time of ${id}`, this.domain.table('marks').put(id, mark))
  }

  /**
   * Forget the records of Sessions that are gone.
   * @param ids - Session ids.
   * @returns when the write has ended; never rejects.
   */
  dropMarks(ids: readonly SessionId[]): Promise<void> {
    const known = ids.filter(id => this.marks.delete(id))
    return known.length === 0 ? Promise.resolve() : this.contain('removal of archive times', this.domain.table('marks').deleteMany(known))
  }

  /**
   * Make the records fit to core. A record counts only when its state is the one of core and its time
   * is not before the time of a chat that stands earlier in the archive; otherwise a change was missed
   * (plugin off, failed write, clock), and the time starts now.
   * @param archived - the archive of core, in archive order.
   * @param listed - every stored Session.
   * @param now - current time.
   * @returns when the writes have ended. The records themselves fit as soon as the call returns.
   */
  fit(archived: readonly SessionId[], listed: ReadonlySet<SessionId>, now: number): Promise<unknown> {
    const writes: Promise<void>[] = []
    const inArchive = new Set(archived)
    let earliest = 0
    for (const id of archived) {
      if (!listed.has(id)) continue
      const mark = this.marks.get(id)
      if (mark?.state === 'archived' && mark.at >= earliest && mark.at <= now) {
        earliest = mark.at
      } else {
        writes.push(this.setMark(id, 'archived', now))
        earliest = now
      }
    }
    for (const [id, mark] of [...this.marks]) {
      if (listed.has(id) && !inArchive.has(id) && (mark.state === 'archived' || mark.at > now)) writes.push(this.setMark(id, 'restored', now))
    }
    writes.push(this.dropMarks([...this.marks.keys()].filter(id => !listed.has(id))))
    return Promise.all(writes)
  }

  /** @returns the deletions that are not settled, by the id of their chat. */
  notes(): Map<SessionId, Note> {
    return new Map(this.domain.table('deleting').entries())
  }

  /**
   * Write down a deletion before it starts.
   * @param root - id of the chat.
   * @param note - its members.
   * @throws when the note is not on disk; then nothing may be deleted.
   */
  async addNote(root: SessionId, note: Note): Promise<void> {
    await this.domain.table('deleting').put(root, note)
  }

  /**
   * Keep only the members that are still open, or remove the note when there are none.
   * @param root - id of the chat.
   * @param open - members that the next run has to settle.
   * @returns when the write has ended; never rejects.
   */
  reduceNote(root: SessionId, open: Note): Promise<void> {
    const table = this.domain.table('deleting')
    return this.contain(`note about the deletion of ${root}`, open.length === 0 ? table.delete(root) : table.put(root, open))
  }

  private async contain(what: string, write: Promise<unknown>): Promise<void> {
    try {
      await write
    } catch (error) {
      this.ctx.logger.warn(`dsh-session-retention: storing the ${what} failed`, error)
    }
  }
}
