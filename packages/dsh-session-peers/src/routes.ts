/**
 * The routes of the popup and the page on the shared `/api` channel. `types.ts` is their contract.
 *
 * The channel owns admission: it answers 401 without a credential and 403 for a Peer that is not an
 * owner, before a route runs. A raw `ctx.webServer` route would receive neither check.
 *
 * @module dsh-session-peers/routes
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchRoute } from '@deepseek-ai/dsh-client-connection'
import { PeersError } from './eligibility.ts'
import type { Externals } from './external.ts'
import { isLoopbackName } from './external-route.ts'
import type { PeerRequests } from './requests.ts'
import { HUMAN } from './store.ts'
import type { Store } from './store.ts'
import { LIMITS } from './threads.ts'
import type { Threads } from './threads.ts'
import {
  AGENT_PATH, DECIDE_PATH, KEY_PATH, KEY_REVOKE_PATH, KEYS_PATH, MESSAGES_PATH, PAGE_ORIGIN_HEADER, POST_PATH, REQUESTS_PATH, SEEN_PATH, THREAD_PATH, THREADS_PATH,
} from './types.ts'
import type {
  AgentPayload, CreateKeyBody, CreateKeyPayload, DecideBody, DecidePayload, ErrorCode, KeysPayload, MessagesPayload, PostBody, PostPayload,
  Recipient, RequestsPayload, RevokeKeyPayload, SeenBody, SeenPayload, ThreadPayload, ThreadsPayload,
} from './types.ts'
import type { Views } from './views.ts'

/** Both verbs reach each route, so a wrong one gets `405` instead of the `404` of the channel. */
const METHODS = ['GET', 'POST'] as const

/** What the routes answer with. */
export interface RouteDeps {
  readonly version: string
  readonly requests: PeerRequests
  readonly store: Store
  readonly threads: Threads
  readonly views: Views
  readonly externals: Externals
  /** @returns whether agents may message now. */
  readonly messaging: () => boolean
}

/** A refusal with its status; `data` only where the contract names it. */
class Refusal extends Error {
  readonly status: number
  readonly code: ErrorCode
  readonly data: unknown

  constructor(status: number, code: ErrorCode, message: string, data?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.data = data
  }
}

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

function refuse({ status, code, message, data }: Refusal, allow?: string): Response {
  return json(status, { success: false, error: { code, message }, ...data === undefined ? {} : { data } }, allow)
}

type Fields = Readonly<Record<string, unknown>>

/** The public address the page was opened under, or `null` when it is none that a tool outside could use. */
function publicOrigin(value: string | null): string | null {
  const url = value === null ? null : URL.parse(value)
  return url !== null && url.protocol === 'https:' && url.origin === value && !isLoopbackName(url.hostname) ? value : null
}

function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null ? value as Fields : {}
}

function decisionOf(body: Fields): DecideBody {
  const { id, revision, decision } = body
  if (typeof id !== 'string' || !Number.isSafeInteger(revision) || (decision !== 'accept' && decision !== 'reject')) {
    throw new Refusal(400, 'INVALID_DECISION', 'the body must be {"id": string, "revision": integer, "decision": "accept" | "reject"}')
  }
  return { id, revision: revision as number, decision }
}

function recipientOf(value: unknown): Recipient {
  const { sessionId, shown } = fieldsOf(value)
  const { stoppedTurn, queuedInputs } = fieldsOf(shown)
  const isCount = (field: unknown): field is number | 'unknown' => field === 'unknown' || (Number.isSafeInteger(field) && Number(field) >= 0)
  if (typeof sessionId !== 'string' || !isCount(queuedInputs) || (stoppedTurn !== null && !isCount(stoppedTurn))) {
    throw new Refusal(400, 'INVALID_POST', 'each entry of to must be {"sessionId": string, "shown": {"stoppedTurn": integer | null | "unknown", "queuedInputs": integer | "unknown"}}')
  }
  return { sessionId, shown: { stoppedTurn, queuedInputs } }
}

/** Check a post of the Human. Whether an empty text is allowed depends on the thread. */
function postOf(body: Fields, threads: Threads): PostBody {
  const { clientId, threadId, title, text, files, resolve, to } = body
  const invalid = (message: string): Refusal => new Refusal(400, 'INVALID_POST', message)
  if (typeof clientId !== 'string' || !/^[\w-]{1,100}$/.test(clientId)) throw invalid('clientId must have 1 to 100 letters, digits, "_" or "-"')
  if (typeof text !== 'string' || text.length > LIMITS.text) throw invalid(`text must be a string of at most ${LIMITS.text} characters`)
  if (resolve !== undefined && typeof resolve !== 'boolean') throw invalid('resolve must be a boolean')
  if (files !== undefined && (!Array.isArray(files) || files.length > LIMITS.files
    || !files.every((file): file is string => typeof file === 'string' && isAbsolute(file)))) {
    throw invalid(`files must be at most ${LIMITS.files} absolute paths`)
  }
  if (!Array.isArray(to) || to.length > LIMITS.recipients) throw invalid(`to must be a list of at most ${LIMITS.recipients} recipients`)
  const recipients = to.map(recipientOf)
  if (new Set(recipients.map(({ sessionId }) => sessionId)).size < recipients.length) throw invalid('to names a Session twice')
  if (threadId === undefined) {
    if (typeof title !== 'string' || title.trim() === '' || title.length > LIMITS.title) {
      throw invalid(`a new thread needs a title of 1 to ${LIMITS.title} characters`)
    }
  } else if (typeof threadId !== 'string' || title !== undefined) throw invalid('threadId must be a string, and a reply has no title')
  if (text.trim() === '') {
    const thread = threadId === undefined ? undefined : threads.get(threadId)
    if (recipients.length > 0 || (thread !== undefined && thread.open !== (resolve === true)) || threadId === undefined) {
      throw invalid('text may be empty only to resolve an open thread or to reopen a resolved one, without recipients')
    }
  }
  return {
    clientId, text, to: recipients,
    ...threadId === undefined ? {} : { threadId },
    ...title === undefined ? {} : { title: title as string },
    ...files === undefined ? {} : { files },
    ...resolve === undefined ? {} : { resolve },
  }
}

function seenOf(body: Fields): SeenBody {
  const { threadId, seq } = body
  if (typeof threadId !== 'string' || !Number.isSafeInteger(seq) || Number(seq) < 0) {
    throw new Refusal(400, 'INVALID_SEEN', 'the body must be {"threadId": string, "seq": integer}')
  }
  return { threadId, seq: seq as number }
}

function keyOrderOf(body: Fields): CreateKeyBody & { readonly reusable: boolean } {
  const { sessionId, name, validHours, reusable = false, reach, address } = body
  if (typeof sessionId !== 'string' || typeof name !== 'string' || typeof validHours !== 'number' || typeof reusable !== 'boolean'
    || (reach !== 'this_machine' && reach !== 'internet') || (reach === 'internet' ? typeof address !== 'string' : address !== undefined)) {
    throw new Refusal(400, 'INVALID_KEY', 'the body must be {"sessionId": string, "name": string, "validHours": integer, "reach": "this_machine"} or the same with "reach": "internet" and "address": string. "reusable": boolean is optional')
  }
  return { sessionId, name, validHours, reusable, reach, ...typeof address === 'string' ? { address } : {} }
}

/** Why a key was not made, in the words of the contract. */
function keyRefusal({ code, message }: PeersError): Refusal {
  switch (code) {
    case 'INVALID_KEY': return new Refusal(400, code, message)
    case 'EXTERNAL_OFF': return new Refusal(409, code, message)
    case 'TOO_MANY_KEYS': return new Refusal(409, code, message)
    case 'TARGET_NOT_FOUND': return new Refusal(404, 'AGENT_NOT_FOUND', message)
    default: return new Refusal(409, 'SESSION_REFUSED', message)
  }
}

function idOf(query: URLSearchParams): string {
  const id = query.get('id')
  if (id === null || id === '') throw new Refusal(400, 'INVALID_QUERY', 'the query needs id')
  return id
}

function fromOf(query: URLSearchParams): number | undefined {
  const from = query.get('from')
  if (from === null) return undefined
  if (!Number.isSafeInteger(Number(from)) || Number(from) <= 0) throw new Refusal(400, 'INVALID_QUERY', 'from must be a positive integer')
  return Number(from)
}

/**
 * Register every route as an effect of the plugin context.
 * @param ctx - Host context owning the `connection` service.
 * @param deps - what the routes answer with.
 */
export function registerRoutes(ctx: Context, { version, requests, store, threads, views, externals, messaging }: RouteDeps): void {
  const register = (
    path: string, method: typeof METHODS[number],
    answer: (input: URLSearchParams | Fields, signal: AbortSignal, here: string | null) => Promise<unknown>,
  ): void => {
    const route: ConnectionFetchRoute = {
      path,
      methods: METHODS,
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method !== method) {
          return refuse(new Refusal(405, 'METHOD_NOT_ALLOWED', `${path} answers ${method} only`), method)
        }
        if (method === 'POST' && request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          return refuse(new Refusal(415, 'UNSUPPORTED_MEDIA_TYPE', `${path} takes application/json`))
        }
        // Only a proposal: the Human sees the address and confirms it with a key.
        const here = publicOrigin(request.headers.get(PAGE_ORIGIN_HEADER))
        if (here !== null) store.proposeAddress(here)
        try {
          const input = method === 'GET' ? new URL(request.url).searchParams : fieldsOf(await request.json().catch(() => undefined))
          return json(200, { success: true, data: await answer(input, request.signal, here) })
        } catch (error) {
          if (error instanceof Refusal) return refuse(error)
          ctx.logger.warn(`${method} ${path} failed`, error)
          return refuse(new Refusal(503, 'THREADS_UNAVAILABLE', error instanceof Error ? error.message : String(error)))
        }
      },
    }
    ctx.effect(() => {
      const dispose = ctx.connection.fetch.register(route)
      return () => { void dispose() }
    }, `dsh-session-peers: ${path}`)
  }
  const get = (path: string, answer: (query: URLSearchParams, signal: AbortSignal, here: string | null) => Promise<unknown>): void => {
    register(path, 'GET', (input, signal, here) => answer(input as URLSearchParams, signal, here))
  }
  const post = (path: string, answer: (body: Fields, signal: AbortSignal, here: string | null) => Promise<unknown>): void => {
    register(path, 'POST', (input, signal, here) => answer(input as Fields, signal, here))
  }

  get(REQUESTS_PATH, async (_query, signal, here): Promise<RequestsPayload> => {
    const waiting = requests.list()
    let counters = { revision: '', unread: 0 }
    let keys = { revision: '', waiting: 0 }
    try {
      counters = { revision: (await views.overview(signal)).revision, unread: views.unread() }
    } catch (error) {
      // The popup must work without the threads.
      ctx.logger.warn('the thread counters cannot be read', error)
    }
    try {
      keys = views.keyCounters(here)
    } catch (error) {
      ctx.logger.warn('the counters of the keys for outside tools cannot be read', error)
    }
    return {
      version, messaging: messaging(), open: waiting.requests.length + waiting.confirmations.length + waiting.external.length, ...waiting,
      threads: counters, keys,
    }
  })
  post(DECIDE_PATH, async (body): Promise<DecidePayload> => {
    const { id, revision, decision } = decisionOf(body)
    const result = await requests.decide(id, revision, decision)
    if (result.status === 'unknown') throw new Refusal(404, 'REQUEST_NOT_FOUND', `no request "${id}"`)
    if (result.status === 'stale') throw new Refusal(409, 'STALE_REVISION', 'the request changed after it was shown', result.view)
    return result.view
  })
  get(THREADS_PATH, async (query, signal): Promise<ThreadsPayload> => {
    const overview = await views.overview(signal)
    return query.get('since') === overview.revision ? { unchanged: true, revision: overview.revision } : overview
  })
  get(THREAD_PATH, async (query, signal): Promise<ThreadPayload> => {
    const page = await views.conversation(idOf(query), query.get('before') ?? undefined, signal)
    if (page === 'no_thread') throw new Refusal(404, 'THREAD_NOT_FOUND', `no thread "${idOf(query)}"`)
    if (page === 'no_post') throw new Refusal(400, 'INVALID_QUERY', `the thread has no post "${query.get('before')}"`)
    return page
  })
  get(AGENT_PATH, async (query, signal): Promise<AgentPayload> => {
    const payload = await views.agent(idOf(query), signal)
    if (payload === undefined) throw new Refusal(404, 'AGENT_NOT_FOUND', `no Session "${idOf(query)}"`)
    return payload
  })
  get(MESSAGES_PATH, async (query): Promise<MessagesPayload> => views.messages(fromOf(query), query.get('since') ?? undefined))
  post(POST_PATH, async (body, signal): Promise<PostPayload> => {
    let result
    try {
      result = await threads.humanPost(postOf(body, threads))
    } catch (error) {
      if (!(error instanceof PeersError)) throw error
      throw error.code === 'THREAD_NOT_FOUND'
        ? new Refusal(404, 'THREAD_NOT_FOUND', error.message)
        : new Refusal(400, 'INVALID_POST', error.message)
    }
    if (result.status === 'reused') throw new Refusal(409, 'CLIENT_ID_REUSED', 'another post was sent with this clientId')
    const view = await views.single(result.postId, signal)
    if (view === undefined) throw new Error(`post ${result.postId} is gone`)
    return { ...view, repeated: result.repeated }
  })
  get(KEYS_PATH, async (_query, _signal, here): Promise<KeysPayload> => views.keys(here))
  post(KEY_PATH, async (body, signal, here): Promise<CreateKeyPayload> => {
    const order = keyOrderOf(body)
    const { proposed, confirmed } = store.addresses()
    if (order.address !== undefined && ![here, proposed, ...confirmed].includes(order.address)) {
      throw new Refusal(409, 'ADDRESS_CHANGED', 'this is not the public address of this host any more; read the keys again')
    }
    try {
      const { key, secret, prompt } = await externals.create({ ...order, createdBy: 'human' }, signal)
      return { key: views.key(key), secret, prompt }
    } catch (error) {
      throw error instanceof PeersError ? keyRefusal(error) : error
    }
  })
  post(KEY_REVOKE_PATH, async ({ id }): Promise<RevokeKeyPayload> => {
    if (typeof id !== 'string') throw new Refusal(400, 'INVALID_KEY', 'the body must be {"id": string}')
    const key = await externals.revoke(id)
    if (key === undefined) throw new Refusal(404, 'KEY_NOT_FOUND', `no key "${id}"`)
    const view = { key: views.key(key) }
    if (view.key.state !== 'revoked') throw new Refusal(409, 'KEY_ENDED', 'the key was used or has expired, so there is nothing to revoke', view)
    return view
  })
  post(SEEN_PATH, async (body): Promise<SeenPayload> => {
    const { threadId, seq } = seenOf(body)
    const thread = threads.get(threadId)
    if (thread === undefined) throw new Refusal(404, 'THREAD_NOT_FOUND', `no thread "${threadId}"`)
    await store.markRead(HUMAN, threadId, Math.min(seq, thread.posts.at(-1)?.seq ?? 0))
    return { unread: views.unread() }
  })
}
