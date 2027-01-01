/**
 * Host plugin: archives chats that are idle for more than some days and deletes them for good after
 * more, except pinned ones. Nothing happens before the Human has confirmed the first clean-up.
 *
 * `chats` says what is due, `sweep` archives and deletes, `settle` cleans up after a deletion, `marks`
 * keeps the records, and `routes` serves the Configure page.
 *
 * @module dsh-session-retention
 */

import type { Context } from '@deepseek-ai/cordis'
import { Records } from './marks.ts'
import { registerRoutes } from './routes.ts'
import type { Config } from './schema.ts'
import { RetentionSweep } from './sweep.ts'
import type { Settings } from './types.ts'

export { Config } from './schema.ts'

/** Loader id of this plugin; it equals the package name and the settings namespace. */
export const name = 'dsh-session-retention'

/** Services this half reads; all of them are present in the `web` profile. */
export const inject = [
  'agents', 'connection', 'sessionPersistence', 'sessionProjections', 'sessions', 'storageDomain', 'workspaceRegistry',
]

const MINUTE = 60_000
/** Time between the start and the first automatic run. */
const START_DELAY = 3 * MINUTE
/** Time between two runs. */
const INTERVAL = 6 * 60 * MINUTE
/** How often the plugin looks at the clock: a timer stands still while the machine sleeps. */
const CHECK = 10 * MINUTE

/**
 * Open the storage, install the listeners and the routes, and start the timer.
 * @param ctx - plugin context that owns every registration.
 * @param config - live plugin configuration.
 * @returns when everything is registered.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const settings = (): Settings => {
    const archiveAfterDays = config.archiveAfterDays.get()
    return {
      autoSweep: config.autoSweep.get(),
      archiveAfterDays,
      // The page refuses a smaller value; a profile file can still have one.
      deleteAfterDays: Math.max(config.deleteAfterDays.get(), archiveAfterDays + 1),
    }
  }
  const records = await Records.open(ctx)
  const sweep = new RetentionSweep(ctx, records, settings)

  // The order of the archive shows a change that the plugin missed while it was off, except for the last chat.
  const last = ctx.workspaceRegistry.archivedSessionIds.at(-1)
  if (last !== undefined) await records.setMark(last, 'archived')

  registerRoutes(ctx, { sweep, records, settings })

  const startedAt = Date.now()
  const check = (): void => {
    const due = sweep.lastRun === null ? startedAt + START_DELAY : sweep.lastRun.finishedAt + INTERVAL
    if (Date.now() >= due) sweep.runAutomatically()
  }
  ctx.effect(() => {
    const first = setTimeout(check, START_DELAY)
    const interval = setInterval(check, CHECK)
    first.unref()
    interval.unref()
    return () => {
      clearTimeout(first)
      clearInterval(interval)
    }
  }, 'dsh-session-retention: timer')
}
