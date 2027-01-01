/**
 * From the stored Sessions to chats, and which of them are due. A chat is a top-level Session with all
 * its subagents and side conversations. The only I/O here is the look at the files of one Session.
 *
 * @module dsh-session-retention/chats
 */

import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { Mark } from './marks.ts'
import type { Settings } from './types.ts'

/** One day in milliseconds. */
export const DAY = 86_400_000

/** Lock file of the JSONL store. Taking the delete lock can create it, so it is not a change of the log. */
const LOCK_FILE = 'session.lock'

/** The files of one Session at one moment. */
export interface StoredLog {
  readonly path: string
  readonly directory: string
  /** Name, size and time of every file, so that also a log that moved to a new format file is seen as changed. */
  readonly files: string
  /** Last change of the log. */
  readonly changedAt: number
  readonly bytes: number
}

/** One Session of a chat as the scan saw it. */
export interface Member {
  readonly id: SessionId
  readonly header: SessionHeader
  /** Absent for a Session without a stored log; its chat counts as active now. */
  readonly log?: StoredLog
  readonly mark?: Mark
}

/** A top-level Session with everything under it. */
export interface Chat {
  readonly id: SessionId
  /** The chat itself first, every subagent after its creator. */
  readonly members: readonly Member[]
  /** Last activity of all members. */
  readonly activeAt: number
  /** Since when it is in the archive, as far as the plugin knows; absent outside the archive. */
  readonly archivedAt?: number
  readonly bytes: number
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/**
 * Look at the files of one Session.
 * @param path - its log file.
 * @returns what is there, or `undefined` when the log is gone.
 * @throws for any other answer of the file system.
 */
export async function readLog(path: string): Promise<StoredLog | undefined> {
  const directory = dirname(path)
  try {
    const names = (await readdir(directory)).filter(name => name !== LOCK_FILE).sort()
    const files = await Promise.all(names.map(async name => ({ name, info: await stat(join(directory, name)) })))
    const log = files.find(({ name }) => name === basename(path))
    if (log === undefined) return undefined
    return {
      path,
      directory,
      files: files.map(({ name, info }) => `${name}:${info.size}:${info.mtimeMs}`).join('|'),
      changedAt: log.info.mtimeMs,
      bytes: files.reduce((sum, { info }) => sum + info.size, 0),
    }
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

/**
 * Ask whether the directory of a Session is still there.
 * @param directory - the directory from the scan.
 * @returns `unknown` for every answer that is neither yes nor no.
 */
export async function presenceOf(directory: string): Promise<'present' | 'gone' | 'unknown'> {
  try {
    await stat(directory)
    return 'present'
  } catch (error) {
    return isMissing(error) ? 'gone' : 'unknown'
  }
}

/**
 * Group the stored Sessions into chats, by the rule of core's own deletion: a Session belongs to its
 * parent when it is a subagent or a side conversation and the parent is listed. Forks stay chats.
 * @param sessions - every stored Session.
 * @param archived - ids in the archive of core.
 * @param now - current time.
 * @returns the chats.
 */
export function chatsOf(sessions: readonly Member[], archived: ReadonlySet<SessionId>, now: number): Chat[] {
  const listed = new Set(sessions.map(({ id }) => id))
  const roots: Member[] = []
  const children = new Map<SessionId, Member[]>()
  for (const session of sessions) {
    const { origin, parentSession } = session.header
    if ((origin === 'subagent' || origin === 'side') && parentSession !== undefined && listed.has(parentSession)) {
      const siblings = children.get(parentSession)
      if (siblings === undefined) children.set(parentSession, [session])
      else siblings.push(session)
    } else {
      roots.push(session)
    }
  }
  return roots.map((root) => {
    const members = [root]
    // The list grows while it is walked, so the children of children are found too.
    for (const member of members) members.push(...children.get(member.id) ?? [])
    return {
      id: root.id,
      members,
      activeAt: Math.max(...members.map(({ header, log, mark }) =>
        log === undefined ? now : Math.max(log.changedAt, header.createdAt, mark?.state === 'restored' ? mark.at : 0))),
      ...archived.has(root.id) ? { archivedAt: root.mark?.at ?? now } : {},
      bytes: members.reduce((sum, { log }) => sum + (log?.bytes ?? 0), 0),
    }
  })
}

/**
 * Decide by time alone what happens to a chat.
 * @param chat - the chat.
 * @param settings - the limits in days.
 * @param now - current time.
 * @param first - the first clean-up, which does not ask for the days in the archive.
 * @returns `waiting` for a chat in the archive whose days are not over, `undefined` for one that is not idle long enough.
 */
export function dueAction(chat: Chat, settings: Settings, now: number, first: boolean): 'archive' | 'delete' | 'waiting' | undefined {
  const idle = now - chat.activeAt
  if (idle <= settings.archiveAfterDays * DAY) return undefined
  const days = settings.deleteAfterDays - settings.archiveAfterDays
  const waited = first || (chat.archivedAt !== undefined && now - chat.archivedAt >= days * DAY)
  if (idle > settings.deleteAfterDays * DAY && waited) return 'delete'
  return chat.archivedAt === undefined ? 'archive' : 'waiting'
}

/**
 * Describe a chat so that a later scan can tell whether it is still the one that was reviewed.
 * @param chat - the chat.
 * @returns a text that changes with the members, their files and their archive records.
 */
export function signatureOf(chat: Chat): string {
  return [
    String(chat.archivedAt),
    ...chat.members.map(({ id, log, mark }) => `${id} ${log?.files} ${mark?.state} ${mark?.at}`).sort(),
  ].join('\n')
}
