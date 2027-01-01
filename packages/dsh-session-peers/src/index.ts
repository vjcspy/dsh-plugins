/**
 * Host plugin: the main agents of different top-level Sessions list, read and message each other.
 *
 * `eligibility` decides who takes part, `outbox` is the way of every message, `delivery` owns the inboxes,
 * `questions` follows what has no answer yet, and `requests` holds the messages that need the consent of
 * the Human. The browser half asks for that consent through `routes`.
 *
 * @module dsh-session-peers
 */

import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import { Briefs } from './brief.ts'
import { Delivery } from './delivery.ts'
import { Eligibility } from './eligibility.ts'
import { Outbox } from './outbox.ts'
import { registerPrompt } from './prompt.ts'
import { Questions } from './questions.ts'
import { PeerRequests } from './requests.ts'
import { registerRoutes } from './routes.ts'
import type { Config } from './schema.ts'
import { PeerStates } from './state.ts'
import { registerTools } from './tools.ts'

export { Config } from './schema.ts'
export type { DecidePayload, GateFacts, GateReason, RequestProblem, RequestsPayload, RequestState, RequestView } from './types.ts'

/** Loader id of this plugin; it equals the package name and the settings namespace. */
export const name = 'dsh-session-peers'

/** `sessionController` exists in the Web composition only, so the plugin never starts elsewhere. */
export const inject = [
  'agents', 'connection', 'sandboxPolicy', 'sessionController', 'sessionData', 'sessionProjections',
  'sessionQuery', 'sessions', 'systemPrompt', 'tools', 'workspaceRegistry',
]

const { version } = createRequire(import.meta.url)('../package.json') as { readonly version: string }

/**
 * Install the projection, the tools, the prompt section and the routes.
 * @param ctx - plugin context that owns every registration.
 * @param config - live plugin configuration.
 * @returns when the projection is ready and everything is registered.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const messaging = (): boolean => config.messaging.get()
  const states = await PeerStates.install(ctx)
  const eligibility = new Eligibility(ctx, states)
  const questions = new Questions(ctx, states)
  const delivery = new Delivery(ctx, states, questions)
  const requests = new PeerRequests(ctx, eligibility, delivery, {
    messaging,
    ttlMinutes: () => config.requestTtlMinutes.get(),
  })
  registerRoutes(ctx, requests, version, messaging)
  registerPrompt(ctx, () => config.announce.get())
  const briefs = new Briefs(ctx, states, eligibility)
  const outbox = new Outbox(ctx, { eligibility, briefs, delivery, questions, requests, messaging })
  registerTools(ctx, { eligibility, briefs, outbox })
}
