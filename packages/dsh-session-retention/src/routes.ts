/**
 * The two fenced routes of the Configure page; `types` is their contract.
 *
 * `ctx.connection.fetch.register` puts them below the shared `/api` channel, which refuses foreign hosts
 * and requests without the browser cookie before a route is looked up.
 *
 * @module dsh-session-retention/routes
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchRoute } from '@deepseek-ai/dsh-client-connection'
import type { Records } from './marks.ts'
import { messageOf } from './settle.ts'
import { PreviewExpiredError, SweepBusyError } from './sweep.ts'
import type { RetentionSweep } from './sweep.ts'
import type { Preview, ReportPayload, Settings } from './types.ts'

const REPORT_PATH = '/api/dsh-session-retention/report'
const SWEEP_PATH = '/api/dsh-session-retention/sweep'

/** What the routes work with. */
export interface RouteDeps {
  readonly sweep: RetentionSweep
  readonly records: Records
  readonly settings: () => Settings
}

function json(status: number, payload: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  })
}

function refuse(status: number, code: string, message: string, headers?: Record<string, string>): Response {
  return json(status, { success: false, error: { code, message } }, headers)
}

/** Both verbs are registered, so that a wrong one gets `405` instead of the `404` of the channel. */
function route(path: string, method: 'GET' | 'POST', answer: (request: Request) => Promise<Response>): ConnectionFetchRoute {
  return {
    path,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method !== method) return refuse(405, 'METHOD_NOT_ALLOWED', `${path} accepts ${method} only`, { allow: method })
      try {
        return await answer(request)
      } catch (error) {
        if (error instanceof SweepBusyError) return refuse(409, 'SWEEP_BUSY', error.message)
        if (error instanceof PreviewExpiredError) return refuse(400, 'PREVIEW_EXPIRED', error.message)
        return refuse(500, 'SWEEP_FAILED', messageOf(error))
      }
    },
  }
}

async function previewIdOf(request: Request): Promise<string | undefined> {
  try {
    const body: unknown = await request.json()
    const previewId = (body as { readonly previewId?: unknown } | null)?.previewId
    return typeof previewId === 'string' ? previewId : undefined
  } catch {
    return undefined
  }
}

/**
 * Register both routes.
 * @param ctx - plugin context that owns the registrations.
 * @param deps - the engine, its records and the live settings.
 */
export function registerRoutes(ctx: Context, { sweep, records, settings }: RouteDeps): void {
  const report = (preview?: Preview): ReportPayload => ({
    settings: settings(),
    confirmedAt: records.confirmedAt ?? null,
    running: sweep.running,
    lastRun: sweep.lastRun,
    pending: sweep.pending(),
    ...preview === undefined ? {} : { preview },
  })
  const routes = [
    route(REPORT_PATH, 'GET', async (request) => {
      const wanted = new URL(request.url).searchParams.get('preview') === '1'
      return json(200, { success: true, data: report(wanted ? await sweep.preview() : undefined) })
    }),
    route(SWEEP_PATH, 'POST', async (request) => {
      const previewId = await previewIdOf(request)
      if (previewId === undefined) return refuse(400, 'INVALID_BODY', `${SWEEP_PATH} needs {"previewId":"..."}`)
      sweep.confirm(previewId)
      return json(202, { success: true, data: report() })
    }),
  ]
  for (const entry of routes) {
    ctx.effect(() => {
      const dispose = ctx.connection.fetch.register(entry)
      return () => { void dispose() }
    }, `dsh-session-retention: ${entry.path}`)
  }
}
