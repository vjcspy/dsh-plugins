/**
 * The two routes of the popup on the shared `/api` channel.
 *
 * The channel owns admission: it answers 401 without a credential and 403 for a Peer that is not an
 * owner, before a route runs. A raw `ctx.webServer` route would receive neither check.
 *
 * @module dsh-session-peers/routes
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchRoute } from '@deepseek-ai/dsh-client-connection'
import type { PeerRequests } from './requests.ts'
import { DECIDE_PATH, REQUESTS_PATH } from './types.ts'
import type { DecidePayload, RequestsPayload } from './types.ts'

/** Both verbs reach each route, so a wrong one gets `405` instead of the `404` of the channel. */
const METHODS = ['GET', 'POST'] as const

function json(status: number, payload: unknown, allow?: string): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...allow === undefined ? {} : { allow },
    },
  })
}

function refuse(status: number, code: string, message: string, extra: { allow?: string; data?: unknown } = {}): Response {
  const { allow, data } = extra
  return json(status, { success: false, error: { code, message }, ...data === undefined ? {} : { data } }, allow)
}

async function decisionOf(request: Request): Promise<{ id: string; revision: number; decision: 'accept' | 'reject' } | undefined> {
  const body: unknown = await request.json().catch(() => undefined)
  if (typeof body !== 'object' || body === null) return undefined
  const { id, revision, decision } = body as Readonly<Record<string, unknown>>
  if (typeof id !== 'string' || typeof revision !== 'number' || !Number.isSafeInteger(revision)) return undefined
  return decision === 'accept' || decision === 'reject' ? { id, revision, decision } : undefined
}

/**
 * Register both routes as effects of the plugin context.
 * @param ctx - Host context owning the `connection` service.
 * @param requests - the request store.
 * @param version - plugin version.
 * @param messaging - whether messages are allowed now.
 */
export function registerRoutes(ctx: Context, requests: PeerRequests, version: string, messaging: () => boolean): void {
  const list: ConnectionFetchRoute = {
    path: REQUESTS_PATH,
    methods: METHODS,
    requestBody: 'buffered',
    fetch: (request) => {
      if (request.method !== 'GET') {
        return Promise.resolve(refuse(405, 'METHOD_NOT_ALLOWED', `${REQUESTS_PATH} answers GET only`, { allow: 'GET' }))
      }
      const open = requests.list()
      const data: RequestsPayload = { version, messaging: messaging(), open: open.length, requests: open }
      return Promise.resolve(json(200, { success: true, data }))
    },
  }
  const decide: ConnectionFetchRoute = {
    path: DECIDE_PATH,
    methods: METHODS,
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method !== 'POST') {
        return refuse(405, 'METHOD_NOT_ALLOWED', `${DECIDE_PATH} answers POST only`, { allow: 'POST' })
      }
      if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        return refuse(415, 'UNSUPPORTED_MEDIA_TYPE', `${DECIDE_PATH} takes application/json`)
      }
      const input = await decisionOf(request)
      if (input === undefined) {
        return refuse(400, 'INVALID_DECISION', 'the body must be {"id": string, "revision": integer, "decision": "accept" | "reject"}')
      }
      const result = await requests.decide(input.id, input.revision, input.decision)
      if (result.status === 'unknown') return refuse(404, 'REQUEST_NOT_FOUND', `no request "${input.id}"`)
      const data: DecidePayload = { request: result.request }
      return result.status === 'stale'
        ? refuse(409, 'STALE_REVISION', 'the request changed after it was shown', { data })
        : json(200, { success: true, data })
    },
  }
  for (const route of [list, decide]) {
    ctx.effect(() => {
      const dispose = ctx.connection.fetch.register(route)
      return () => { void dispose() }
    }, `dsh-session-peers: ${route.path}`)
  }
}
