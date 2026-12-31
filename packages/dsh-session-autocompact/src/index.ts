/**
 * Host plugin: compaction at an absolute token limit, and one restore message after any compaction.
 *
 * One `agent/pre-step` listener runs in front of every other one. Before delegating it compacts the
 * Session through a private engine when the estimated pressure (durable surface plus the claimed
 * input) reaches the route's limit. After delegating it adds the restore message to a step that
 * already admits messages, so it never causes a request of its own.
 *
 * Every failure is caught and logged, because a throw from `agent/pre-step` ends the turn. Only
 * cancellation propagates.
 *
 * @module dsh-session-autocompact
 */

import type { Context, Events } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { anchorProjection } from './anchors.ts'
import { CheckpointEngine } from './engine.ts'
import { resolveLimit } from './limits.ts'
import { selectRange } from './range.ts'
import { buildRestore, dueCompaction } from './restore.ts'
import { assertValidConfig } from './schema.ts'
import type { Config } from './schema.ts'

export { Config } from './schema.ts'
export type { ModelLimit } from './limits.ts'
export type { AutocompactRestoreSource } from './message-source.ts'

/** Loader id of this plugin; it equals the package name and the settings namespace. */
export const name = 'dsh-session-autocompact'

/** `sessions` is what the private engine needs beyond this module's own reads. */
export const inject = ['llm', 'tokenMeter', 'sessions', 'sessionProjections']

/** Payload of one `agent/pre-step` dispatch. */
type PreStep = Parameters<Events['agent/pre-step']>[0]

/** Position after an unsuccessful compaction; the next attempt waits for growth above it. */
interface Attempt {
  readonly key: string
  readonly pressure: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Growth required after an unsuccessful compaction before the next attempt. */
function requiredGrowth(limit: number): number {
  return Math.max(10_000, limit * 0.05)
}

/**
 * Install the projection, the private engine and the step listener.
 * @param ctx - plugin context that owns all three.
 * @param config - limits, retained tail, restore switch and output bounds.
 * @returns when the listener is installed and the projection and engine are ready.
 * @throws Error when the configuration holds duplicate routes or a limit not above `retainTokens`.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  assertValidConfig(config)
  // Guards every candidate resolved after activation, a settings write included. Prepended so that
  // `next()` returns the schema-resolved value.
  ctx.on('internal/config', (fiber, next) => {
    const value: unknown = next()
    if (fiber === ctx.fiber) assertValidConfig(value as Config)
    return value
  }, { prepend: true })

  const anchors = await ctx.sessionProjections.register(anchorProjection)
  // Isolated: the engine must never become the `compaction` service other plugins read.
  const realm = ctx.isolate('compaction')
  await realm.plugin(CheckpointEngine, {
    auto: false,
    maxTokens: config.summaryMaxTokens,
    // The restore message quotes the prompts, and a summary that covers only a part is a failure.
    quoteTokens: 0,
    maxSummaryOmissions: 0,
  })

  const attempts = new WeakMap<Session, Attempt>()
  /** Freed tokens of this plugin's newest compaction, measured with the provider-anchored meter. */
  const freed = new WeakMap<Session, { readonly compactionId: string; readonly tokens: number }>()
  const reportedNoRoom = new WeakMap<Session, string>()

  async function compactIfDue({ agent, messages, signal, modelSelection }: PreStep): Promise<void> {
    const { session } = agent
    const route = session.requestHeader()?.config
    // Without a header there is nothing to measure, and a model switch is checked by core.
    if (!config.enabled.get() || signal.aborted || route === undefined
      || route.provider !== modelSelection.provider || route.model !== modelSelection.model) return
    const state = anchors.stateOf(session)
    if (messages.length === 0 && !state.toolResultsPending) return

    const claimed = messages.reduce((total, message) => total + ctx.tokenMeter.estimateMessage(message), 0)
    const pressureNow = (): number => ctx.tokenMeter.measure(session).totalTokens + claimed
    const limit = resolveLimit(config.limitTokens.get(), config.modelLimits.get(), route.provider, route.model)
    const before = pressureNow()
    if (before < limit) return

    const retainTokens = config.retainTokens.get()
    const keyAt = (checkpoint: string | undefined): string =>
      JSON.stringify([route.provider, route.model, limit, retainTokens, checkpoint])
    const key = keyAt(state.checkpoint?.compactionId)
    const last = attempts.get(session)
    if (last?.key === key && before < last.pressure + requiredGrowth(limit)) return

    const where = `session=${session.id} route=${route.provider}/${route.model} limit=${String(limit)}`
    try {
      const engine = realm.get('compaction')
      if (engine === undefined) throw new Error('the private compaction engine is not active')
      const range = await selectRange(session, ctx.tokenMeter, retainTokens)
      if (range === undefined) throw new Error(`nothing before the last ${String(retainTokens)} tokens can be compacted`)
      const { compactionId } = await engine.compactRegion(range.start, range.end, agent, signal)
      const after = pressureNow()
      freed.set(session, { compactionId, tokens: Math.max(0, before - after) })
      if (after >= limit) {
        attempts.set(session, { key: keyAt(compactionId), pressure: after })
        ctx.logger.warn(`dsh-session-autocompact: still above the limit after compaction (${where} before=${String(before)} after=${String(after)})`)
        return
      }
      attempts.delete(session)
      ctx.logger.info(`dsh-session-autocompact: compacted (${where} before=${String(before)} after=${String(after)})`)
    } catch (error: unknown) {
      signal.throwIfAborted()
      attempts.set(session, { key, pressure: before })
      ctx.logger.warn(`dsh-session-autocompact: compaction failed: ${messageOf(error)}; the Session keeps its context (${where} pressure=${String(before)})`)
    }
  }

  async function withRestore({ agent, signal, modelSelection }: PreStep, decision: PreStepDecision): Promise<PreStepDecision> {
    if (decision.kind !== 'enter' || decision.messages.length === 0 || !config.restore.get() || signal.aborted) return decision
    const { session } = agent
    const state = anchors.stateOf(session)
    const compactionId = dueCompaction(state)
    if (compactionId === undefined) return decision
    const own = freed.get(session)
    const result = await buildRestore(ctx, {
      agent, config, state, messages: decision.messages, modelSelection, signal,
      freedTokens: own?.compactionId === compactionId ? own.tokens : undefined,
    }, compactionId)
    if (result.kind === 'message') return { ...decision, messages: [result.message, ...decision.messages] }
    if (result.kind === 'no-room' && reportedNoRoom.get(session) !== compactionId) {
      reportedNoRoom.set(session, compactionId)
      ctx.logger.warn(`dsh-session-autocompact: no restore block fits its budget of ${String(result.budget)} tokens (session=${session.id} compaction=${compactionId})`)
    }
    return decision
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const { agent: { session }, signal } = payload
    try {
      await compactIfDue(payload)
    } catch (error: unknown) {
      signal.throwIfAborted()
      ctx.logger.warn(`dsh-session-autocompact: limit check failed: ${messageOf(error)} (session=${session.id})`)
    }
    // Outside any containment: a rejection from the rest of the chain is not this plugin's to hide.
    const decision = await next()
    try {
      return await withRestore(payload, decision)
    } catch (error: unknown) {
      signal.throwIfAborted()
      ctx.logger.warn(`dsh-session-autocompact: restore failed: ${messageOf(error)} (session=${session.id})`)
      return decision
    }
  }, { prepend: true })
}
