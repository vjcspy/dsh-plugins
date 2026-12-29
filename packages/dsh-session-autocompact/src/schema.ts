/**
 * Plugin entry configuration schema.
 *
 * The five fields the Configure page edits are VOLATILE, because the settings service refuses a
 * write to any other field; readers call `.get()` at the moment of use, so a save applies without a
 * reload. The two output bounds are not volatile: a change reloads the plugin.
 *
 * @module dsh-session-autocompact/schema
 */

import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { limitProblem, MIN_LIMIT_TOKENS } from './limits.ts'
import type { ModelLimit } from './limits.ts'

/** Resolved plugin entry configuration. */
export interface Config {
  /** Switches the plugin's own trigger; the restore message has its own switch. */
  readonly enabled: Volatile<boolean>
  /** Limit of every route without an override, in estimated tokens. */
  readonly limitTokens: Volatile<number>
  /** Exact provider/model overrides. */
  readonly modelLimits: Volatile<readonly ModelLimit[]>
  /** Recent messages kept verbatim after the checkpoint, in estimated tokens. */
  readonly retainTokens: Volatile<number>
  /** Adds the restore message after any compaction. */
  readonly restore: Volatile<boolean>
  /** Output cap of the summary request, reasoning included. */
  readonly summaryMaxTokens: number
  /** Upper bound of the rendered restore message, wrappers included. */
  readonly restoreTokens: number
}

/** The plugin entry schema; its defaults are the shipped policy. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile()
    .description('Compact a Session when its estimated context reaches the limit.'),
  limitTokens: z.natural().min(MIN_LIMIT_TOKENS).default(400_000).volatile()
    .description('Limit in estimated tokens for every route without an override.'),
  modelLimits: z.array(z.object({
    provider: z.string().min(1).required(),
    model: z.string().min(1).required(),
    limitTokens: z.natural().min(MIN_LIMIT_TOKENS).required(),
  })).default([]).volatile()
    .description('Exact provider/model overrides.'),
  retainTokens: z.natural().default(20_000).volatile()
    .description('Recent messages kept verbatim after the summary, in estimated tokens.'),
  restore: z.boolean().default(true).volatile()
    .description('Add one bounded message after any compaction with the context it removed.'),
  summaryMaxTokens: z.natural().min(8192).default(32_768)
    .description('Output cap of the summary request, reasoning included.'),
  restoreTokens: z.natural().default(40_000)
    .description('Upper bound of the restore message, in estimated tokens.'),
})

/**
 * Reject values the field schemas accept but the plugin cannot run with.
 * @param config - a schema-resolved configuration.
 * @throws Error naming the first problem.
 */
export function assertValidConfig(config: Config): void {
  const problem = limitProblem(config.limitTokens.get(), config.modelLimits.get(), config.retainTokens.get())
  if (problem !== undefined) throw new Error(`dsh-session-autocompact: ${problem}`)
}
