/**
 * Plugin entry configuration schema.
 *
 * Every field is VOLATILE, because the settings service refuses a write to any other field; readers
 * call `.get()` at the moment of use, so a save applies without a reload.
 *
 * @module dsh-session-peers/schema
 */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ExternalSetting } from './types.ts'

/** Resolved plugin entry configuration. */
export interface Config {
  /** Allows messages between Sessions. Off: no new message, and open requests stay undecided. */
  readonly messaging: Volatile<boolean>
  /** Adds the prompt section that tells a root agent about the tools. */
  readonly announce: Volatile<boolean>
  /** Lifetime of a request that waits for the Human, in minutes. */
  readonly requestTtlMinutes: Volatile<number>
  /** Days without activity after which a thread or a direct message is removed. */
  readonly threadRetentionDays: Volatile<number>
  /** Tells two agents that wrote the same file about each other. */
  readonly fileNotices: Volatile<boolean>
  /** Which outside tools may use a one-time key: none, those on this machine, or also those on the internet. */
  readonly externalMessages: Volatile<ExternalSetting>
}

/** The plugin entry schema; its defaults are the shipped policy. */
export const Config = z.object({
  messaging: z.boolean().default(true).volatile()
    .description('Allow messages between the main agents of different Sessions.'),
  announce: z.boolean().default(true).volatile()
    .description('Tell every main agent in its system prompt that it can contact other Sessions.'),
  requestTtlMinutes: z.natural().min(5).max(10_080).default(1440).volatile()
    .description('Minutes after which a request that nobody decided expires.'),
  threadRetentionDays: z.natural().min(1).max(365).default(30).volatile()
    .description('Days without activity after which a thread is removed.'),
  fileNotices: z.boolean().default(true).volatile()
    .description('Tell two agents when both changed the same file within two hours.'),
  externalMessages: z.union([z.const('off'), z.const('this_machine'), z.const('internet')]).default('internet').volatile()
    .description('Who may send one message into a Session with a one-time key: nobody, tools on this computer, or also tools on the internet.'),
})
