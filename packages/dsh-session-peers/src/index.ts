/**
 * Host plugin: the main agents of different top-level Sessions list, read and message each other, and
 * talk in shared threads.
 *
 * `eligibility` decides who takes part, `outbox` is the way of every message, `delivery` owns the inboxes,
 * `questions` follows what has no answer yet, and `requests` holds what needs the consent of the Human.
 * `external` takes the one message of a tool outside DSH and brings it into its Session.
 * `threads` posts, `notices` tells running agents about it, `touches` knows who wrote which file, and
 * `store` keeps all of it. The browser half works through `routes`, whose contract is `types`.
 *
 * @module dsh-session-peers
 */

import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import { Briefs } from './brief.ts'
import { Delivery } from './delivery.ts'
import { Eligibility } from './eligibility.ts'
import { Externals } from './external.ts'
import { registerExternalRoute } from './external-route.ts'
import { Notices } from './notices.ts'
import { Outbox } from './outbox.ts'
import { registerPrompt } from './prompt.ts'
import { Questions } from './questions.ts'
import { PeerRequests } from './requests.ts'
import { registerRoutes } from './routes.ts'
import type { Config } from './schema.ts'
import { PeerStates } from './state.ts'
import { Store } from './store.ts'
import { Threads } from './threads.ts'
import { registerTools } from './tools.ts'
import { Touches } from './touches.ts'
import type { ExternalSetting } from './types.ts'
import { Views } from './views.ts'

export { Config } from './schema.ts'
export type * from './types.ts'

/** Loader id of this plugin; it equals the package name and the settings namespace. */
export const name = 'dsh-session-peers'

/** `sessionController` exists in the Web composition only, so the plugin never starts elsewhere. */
export const inject = [
  'agents', 'connection', 'sandboxPolicy', 'sessionController', 'sessionData', 'sessionProjections',
  'sessionQuery', 'sessions', 'storageDomain', 'subagents', 'systemPrompt', 'tools', 'webServer', 'workspaceRegistry',
]

const { version } = createRequire(import.meta.url)('../package.json') as { readonly version: string }

/**
 * Install the projection, the storage, the tools, the prompt section, the notices and the routes.
 * @param ctx - plugin context that owns every registration.
 * @param config - live plugin configuration.
 * @returns when the projection and the storage are ready and everything is registered.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const messaging = (): boolean => config.messaging.get()
  const fileNotices = (): boolean => config.fileNotices.get()
  const states = await PeerStates.install(ctx)
  const store = await Store.open(ctx, () => config.threadRetentionDays.get())
  const eligibility = new Eligibility(ctx, states)
  const questions = new Questions(ctx, states)
  const delivery = new Delivery(ctx, states, questions)
  const requests = new PeerRequests(ctx, eligibility, delivery, {
    messaging,
    ttlMinutes: () => config.requestTtlMinutes.get(),
  })
  const briefs = new Briefs(ctx, states, eligibility)
  const touches = new Touches(ctx, store, fileNotices)
  const setting = (): ExternalSetting => config.externalMessages.get()
  // Before the outbox: of two messages that wait for the same idle agent, the one from outside goes first.
  const externals = new Externals(ctx, {
    store, states, eligibility, briefs, delivery, requests, setting, ttlMinutes: () => config.requestTtlMinutes.get(),
  })
  const outbox: Outbox = new Outbox(ctx, {
    states, store, eligibility, briefs, delivery, questions, requests, messaging,
    copyToThread: (agent, thread, text, silent) => threads.copy(agent, thread, text, silent),
  })
  const threads: Threads = new Threads(ctx, { store, states, eligibility, briefs, delivery, questions, requests, outbox, touches, messaging })
  new Notices(ctx, { store, threads, touches, briefs, messaging, fileNotices })
  const views = new Views(ctx, { store, threads, touches, briefs, eligibility, requests, setting })
  registerRoutes(ctx, { version, requests, store, threads, views, externals, messaging })
  registerExternalRoute(ctx, { externals, store, setting })
  registerPrompt(ctx, () => config.announce.get())
  registerTools(ctx, { eligibility, briefs, outbox, store, threads, touches, states, externals })
}
