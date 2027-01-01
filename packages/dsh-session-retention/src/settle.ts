/**
 * What is left to do after a deletion, also after one that a crash interrupted: the registry, the rows
 * that other stores keep about the Session, and the announcement.
 *
 * Only ids of the note are touched, and only when their directory is gone. Schedules are never touched.
 *
 * @module dsh-session-retention/settle
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { presenceOf } from './chats.ts'
import type { Note, Records } from './marks.ts'

/**
 * Tables keyed by Session id whose owners do not clean up after a deletion. `session_projcache` belongs to
 * core and holds content, so it has to work; the other owner is an optional plugin.
 */
const FOREIGN_ROWS = [
  { domain: 'session_projcache', table: 'sessions', required: true },
  { domain: 'dsh_session_workspaces', table: 'labels', required: false },
  { domain: 'dsh_session_workspaces', table: 'pins', required: false },
] as const

/** What the directories say about the members of one note. */
export interface Settled {
  readonly gone: readonly SessionId[]
  readonly present: readonly SessionId[]
  /** Why the note stays open. */
  readonly problem?: string
}

/** What {@link settle} works with. */
export interface SettleDeps {
  readonly ctx: Context
  readonly records: Records
  /** Take an id out of the archive without the plugin seeing it as a restore. */
  readonly unarchive: (id: SessionId) => Promise<void>
}

/**
 * @param error - anything that was thrown.
 * @returns one line for the page; the failures of event listeners are listed one by one.
 */
export function messageOf(error: unknown): string {
  if (error instanceof AggregateError) return error.errors.map(messageOf).join('; ')
  return error instanceof Error ? error.message : String(error)
}

/**
 * Take deleted ids out of the registry, as far as it still holds them. None of these calls asks whether
 * the Session exists, so they also work after a restart.
 * @param deps - the registry and how to leave the archive.
 * @param ids - deleted Sessions.
 * @returns what went wrong.
 */
export async function leaveRegistry({ ctx, unarchive }: SettleDeps, ids: readonly SessionId[]): Promise<string[]> {
  const registry = ctx.workspaceRegistry
  const problems: string[] = []
  const attempt = async (call: () => Promise<void> | undefined): Promise<void> => {
    try {
      await call()
    } catch (error) {
      problems.push(messageOf(error))
    }
  }
  for (const id of ids) {
    await attempt(() => registry.resolveBySession(id)?.detachSession(id))
    if (registry.pinnedSessionIds.includes(id)) await attempt(() => registry.unpinSession(id))
    if (registry.archivedSessionIds.includes(id)) await attempt(() => unarchive(id))
  }
  return problems
}

async function removeRows(ctx: Context, ids: readonly SessionId[]): Promise<string[]> {
  const problems: string[] = []
  for (const { domain, table, required } of FOREIGN_ROWS) {
    let rows
    try {
      rows = ctx.storageDomain.get(domain)?.table(table)
    } catch (error) {
      ctx.logger.warn(`dsh-session-retention: ${messageOf(error)}`)
    }
    if (rows === undefined) {
      if (required) problems.push(`the storage ${domain} is not open`)
      continue
    }
    try {
      await rows.deleteMany(ids)
    } catch (error) {
      problems.push(messageOf(error))
    }
  }
  return problems
}

/**
 * Settle one note. The directories decide about each member, not the Session list, which leaves out a log
 * with an unreadable header.
 * @param deps - storage, registry and how to leave the archive.
 * @param root - id of the chat.
 * @param note - its members.
 * @returns what is gone and what is still there. Members that could not be settled stay in the note.
 */
export async function settle(deps: SettleDeps, root: SessionId, note: Note): Promise<Settled> {
  const { ctx, records } = deps
  const gone: SessionId[] = []
  const present: SessionId[] = []
  const open: Note = []
  const problems: string[] = []
  for (const member of note) {
    const presence = await presenceOf(member.directory)
    if (presence === 'gone') gone.push(member.id as SessionId)
    else if (presence === 'present') present.push(member.id as SessionId)
    else {
      open.push(member)
      problems.push(`the directory of ${member.id} cannot be read`)
    }
  }
  if (gone.length > 0) {
    const failures = [...await leaveRegistry(deps, gone), ...await removeRows(ctx, gone)]
    await records.dropMarks(gone)
    if (failures.length > 0) {
      problems.push(...failures)
      open.push(...note.filter(({ id }) => gone.includes(id as SessionId)))
    } else {
      ctx.parallel('workspace/session-deleted', { sessionIds: gone }).catch((error: unknown) => {
        ctx.logger.warn(`dsh-session-retention: a listener of the deletion of ${root} failed: ${messageOf(error)}`)
      })
    }
  }
  await records.reduceNote(root, open)
  return { gone, present, ...problems[0] === undefined ? {} : { problem: problems[0] } }
}
