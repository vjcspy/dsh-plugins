/**
 * The contract between the routes and the Configure page. Times are milliseconds since 1970.
 *
 * @module dsh-session-retention/types
 */

/** The settings as the engine uses them. */
export interface Settings {
  readonly autoSweep: boolean
  readonly archiveAfterDays: number
  /** At least one day more than `archiveAfterDays`. */
  readonly deleteAfterDays: number
}

/** Why a chat that is idle long enough was left alone. */
export type KeptReason = 'pinned' | 'inUse' | 'loaded' | 'waiting' | 'changed'

/** What a run did. */
export interface RunReport {
  readonly kind: 'automatic' | 'confirmed'
  readonly startedAt: number
  finishedAt: number
  /** Chats moved into the archive. */
  archived: number
  /** Chats that are completely gone. */
  deletedChats: number
  /** Session directories that are gone, also of chats that were deleted only in part. */
  deletedSessions: number
  deletedBytes: number
  /** Chats left alone. A loaded chat that is not in the archive yet is archived too. */
  readonly kept: Record<KeptReason, number>
  /** Sessions whose log disappeared during the scan; their chats count as active. */
  missing: number
  failed: number
  /** The first failure of one chat. */
  reason: string | null
  /** The run stopped before the end of its list. */
  interrupted: boolean
  /** The run as a whole failed, for example because the Session store cannot be listed. */
  error: string | null
}

/** How far the current run is. */
export interface Progress {
  readonly kind: RunReport['kind']
  /** Chats to work on; `null` while the Session store is read. */
  total: number | null
  done: number
}

/** One frozen review. */
export interface Preview {
  readonly previewId: string
  readonly expiresAt: number
  /** The first clean-up deletes without the days in the archive. */
  readonly first: boolean
  /** All chats of the store. */
  readonly chats: number
  readonly archive: { readonly chats: number; readonly ids: readonly string[] }
  readonly delete: {
    readonly chats: number
    /** Session directories: the chats with all their subagents. */
    readonly sessions: number
    readonly bytes: number
    readonly ids: readonly string[]
    /** The chats that were used last. */
    readonly latest: readonly { readonly id: string; readonly title: string | null; readonly idleDays: number }[]
  }
  /** Ids of the idle chats that are left alone. A loaded chat can also be in `archive`. */
  readonly kept: Readonly<Record<KeptReason, readonly string[]>>
  readonly missing: number
}

/** What both routes answer. */
export interface ReportPayload {
  readonly settings: Settings
  /** When the first clean-up was worked through; until then nothing runs on its own. */
  readonly confirmedAt: number | null
  readonly running: Progress | null
  /** The last run since the start of the host. */
  readonly lastRun: RunReport | null
  /** Deletions that are not settled: rows or registry entries are still to be removed. */
  readonly pending: { readonly chats: number; readonly reason: string | null }
  /** Only for `?preview=1`. */
  readonly preview?: Preview
}
