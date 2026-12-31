/**
 * Host plugin: a last-resort, delayed retry of a model request whose failure every other
 * `agent/request-finish` listener declined.
 *
 * The event also fires for every successful attempt, and a `retry` answer resends any of them, so
 * the listener leaves each finish other than `error` and `aborted` to the chain. For those two it
 * delegates first (`await next()`) and returns a downstream retry unchanged, `beforeResend`
 * included, so `llm-retry` and compaction recovery keep priority. It claims a failure only when the
 * rest of the chain declined it, its `failure.code` is listed in `codes`, and the provider retry
 * policy is absent or `normal` (an `always` policy belongs to `llm-retry`). It then appends `llm/retry`,
 * waits `delayMs` (cancelled by the turn signal and by plugin disposal), appends
 * `llm/retry-started`, and returns `{ kind: 'retry' }`: the agent loop prepares a new request
 * for the same open turn and step. At most `maxAttempts` retries run per (provider, turn, step).
 *
 * The chain position (`retry`, `retryId`) is a host-only session projection folded from the
 * committed `llm/retry` events that carry this plugin's constant `policyKey`, reset on
 * `step/start` and `turn/end`. A hot reload re-folds the log, so the next failure continues the
 * chain the log already holds. That keeps the released V4 retry chain invariant: one `retryId`
 * per (provider, policyKey, turn, step) chain, attempts numbered from 1 without a gap, and one
 * `llm/retry-started` per completed wait.
 *
 * The listener is untagged on the plugin root context, so scope-filtered dispatch admits it for
 * every native Agent: top-level Sessions and subagent, workflow and team children.
 *
 * @module dsh-request-retry-fallback
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { RequestFinishAction, RequestFinishPayload } from '@deepseek-ai/dsh-agent'
// Type-only: `RetryId` and the `llm/retry` / `llm/retry-started` `SessionEventMap` members.
import type { RetryId } from '@deepseek-ai/dsh-llm-retry'
// Type-only: pulls the `ctx.sessionProjections` service merge.
import type {} from '@deepseek-ai/dsh-session-projection'

/** Loader id of this plugin; it equals the package name and the configuration namespace. */
export const name = 'dsh-request-retry-fallback'

/** The chain position lives in a session projection; the base bundle mounts the registry. */
export const inject = ['sessionProjections']

/** Plugin entry configuration. A change reloads the plugin; the chain continues from the log. */
export interface Config {
  /** `LlmFailure.code` values retried when no other recovery listener retries them. */
  codes: string[]
  /** Wait before each retried request, in milliseconds. */
  delayMs: number
  /** Maximum retries this plugin schedules for one failed step. */
  maxAttempts: number
}

/** The plugin entry schema; its defaults are the shipped policy. */
export const Config: z<Partial<Config>, Config> = z.object({
  codes: z.array(z.string().min(1)).default(['AMBIGUOUS_DELIVERY'])
    .description('Failure codes (LlmFailure.code) retried after the delay when no other recovery listener retries them. Must name at least one code.'),
  delayMs: z.natural().min(1000).max(600_000).default(30_000)
    .description('Wait before each retried request, in milliseconds. Stop cancels the wait.'),
  maxAttempts: z.natural().min(1).max(20).default(3)
    .description('Maximum retries scheduled for one failed step; afterwards the failure stays terminal.'),
})

/**
 * Chain key of every `llm/retry` this plugin appends. A protocol identifier, not a tunable: it
 * never follows configuration, so a config edit inside a step continues the same chain, and its
 * first element keeps it distinct from every `llm-retry` policy key.
 */
const POLICY_KEY = JSON.stringify(['dsh-request-retry-fallback', 1])

/** Newest scheduled attempt of this plugin's chain for one provider in the open step. */
interface FallbackChain {
  retry: number
  retryId: RetryId
}

/** Chain positions of the open step, keyed by provider; at most one entry per provider. */
type FallbackState = Record<string, FallbackChain>

const fallbackStateSchema: zod.ZodType<FallbackState> = zod.record(zod.string(), zod.object({
  retry: zod.number().int().nonnegative(),
  retryId: zod.custom<RetryId>(value => typeof value === 'string'),
}))

/** The normalized failure an `error` or `aborted` finish carries. */
type RequestFailure = Extract<RequestFinishPayload['reason'], { kind: 'error' | 'aborted' }>['failure']

function cancellableDelay(delayMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, delayMs)
    function onAbort(): void {
      clearTimeout(timer)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Install the fallback listener and its chain projection.
 * @param ctx - plugin context that owns the listener, the projection, and the active waits.
 * @param config - failure codes, the fixed delay, and the per-step retry cap.
 * @returns when the listener is installed and the projection registration is ready.
 * @throws Error when `codes` is empty.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (config.codes.length === 0) {
    throw new Error('dsh-request-retry-fallback: codes must name at least one failure code')
  }
  const projectionReady = ctx.sessionProjections.register({
    key: 'dshRequestRetryFallback',
    stateVersion: 1,
    stateSchema: fallbackStateSchema,
    init: () => ({}),
    apply: (state, event) => {
      if (event.type === 'step/start' || event.type === 'turn/end') return {}
      if (event.type !== 'llm/retry' || event.data.policyKey !== POLICY_KEY) return state
      return { ...state, [event.data.provider]: { retry: event.data.retry, retryId: event.data.retryId } }
    },
  })
  const lifetime = new AbortController()
  // Only plugin-owned work: downstream recovery from `next()` is never tracked here.
  const active = new Set<Promise<RequestFinishAction>>()

  function track(operation: Promise<RequestFinishAction>): Promise<RequestFinishAction> {
    const tracked = operation.finally(() => active.delete(tracked))
    active.add(tracked)
    return tracked
  }

  async function fallback(
    { agent, turn, step, config: { provider }, signal }: RequestFinishPayload,
    failure: RequestFailure,
    downstream: RequestFinishAction,
  ): Promise<RequestFinishAction> {
    const handle = await projectionReady
    if (signal.aborted || ctx.fiber.uid === null || lifetime.signal.aborted) return downstream
    const { delayMs, maxAttempts } = config
    const prior = handle.stateOf(agent.session)[provider]
    const previous = prior?.retry ?? 0
    const where = `session=${agent.session.id} origin=${agent.session.header.origin ?? 'main'} `
      + `turn=${String(turn)} step=${String(step)} provider=${provider} code=${failure.code}`
    if (previous >= maxAttempts) {
      ctx.logger.warn(`dsh-request-retry-fallback: gave up after ${String(previous)}/${String(maxAttempts)} attempts (${where})`)
      return downstream
    }
    const retry = previous + 1
    const retryId = prior?.retryId ?? brandString<RetryId>(randomUUID())
    agent.session.append('llm/retry', {
      retryId,
      turn,
      step,
      provider,
      mode: 'normal',
      policyKey: POLICY_KEY,
      retry,
      maxRetries: maxAttempts,
      delayMs,
      failure,
    })
    ctx.logger.info(`dsh-request-retry-fallback: retry ${String(retry)}/${String(maxAttempts)} scheduled in ${String(delayMs)} ms (${where})`)
    const fused = AbortSignal.any([signal, lifetime.signal])
    if (!await cancellableDelay(delayMs, fused) || fused.aborted) {
      const cause = signal.aborted ? 'turn aborted' : 'plugin disposed'
      ctx.logger.info(`dsh-request-retry-fallback: retry ${String(retry)}/${String(maxAttempts)} cancelled: ${cause} (${where})`)
      return downstream
    }
    agent.session.append('llm/retry-started', { retryId, turn, step, retry })
    return { kind: 'retry' }
  }

  const disposeListener = ctx.on('agent/request-finish', async (
    payload,
    next: () => Promise<RequestFinishAction>,
  ) => {
    const { reason } = payload
    if (reason.kind !== 'error' && reason.kind !== 'aborted') return next()
    const downstream = await next()
    if (downstream?.kind === 'retry') return downstream
    if (payload.retryPolicy?.mode === 'always' || !config.codes.includes(reason.failure.code)) return downstream
    if (payload.signal.aborted || lifetime.signal.aborted) return downstream
    return track(fallback(payload, reason.failure, downstream))
  })

  ctx.effect(() => async () => {
    disposeListener()
    lifetime.abort(new Error('dsh-request-retry-fallback plugin disposed'))
    await Promise.allSettled([...active])
  }, 'dsh-request-retry-fallback: abort and drain plugin-owned waits')
  await projectionReady
}
