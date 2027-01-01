/**
 * Plugin entry configuration schema.
 *
 * Every field is VOLATILE, because the settings service refuses a write to any other field; readers
 * call `.get()` at the moment of use, so a save applies without a reload.
 *
 * @module dsh-session-retention/schema
 */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

/** Resolved plugin entry configuration. */
export interface Config {
  /** Runs the policy on its own. Without the first confirmation it does nothing anyway. */
  readonly autoSweep: Volatile<boolean>
  /** A chat is archived after more than this many days without activity. */
  readonly archiveAfterDays: Volatile<number>
  /** A chat is deleted for good after more than this many days without activity. */
  readonly deleteAfterDays: Volatile<number>
}

/** The plugin entry schema; its defaults are the shipped policy. */
export const Config = z.object({
  autoSweep: z.boolean().default(true).volatile()
    .description('Archive and delete idle chats automatically, after the first clean-up was confirmed on the page.'),
  archiveAfterDays: z.natural().min(1).max(3650).default(7).volatile()
    .description('Archive a chat after more than this many days without activity.'),
  deleteAfterDays: z.natural().min(2).max(3650).default(14).volatile()
    .description('Delete a chat for good after more than this many days without activity.'),
})
