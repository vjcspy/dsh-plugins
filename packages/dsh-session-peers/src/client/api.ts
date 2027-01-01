/**
 * The only way of the browser half to the plugin's routes, and the one shape in which a failure travels.
 *
 * @module dsh-session-peers/client/api
 */

import { PAGE_ORIGIN_HEADER } from '../types.ts'
import type { Answer, ErrorCode } from '../types.ts'

/** A read that takes longer counts as failed, so that the next poll can start. */
const READ_TIMEOUT_MS = 15_000

/** Why a call did not succeed. Without a `code` no answer of the plugin arrived, and the outcome is not known. */
export interface Failure {
  readonly code: ErrorCode | undefined
  readonly message: string
}

/** Outcome of one call. A refusal has `data` only for `STALE_REVISION`: what is valid now. */
export type Result<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly failure: Failure; readonly data?: T | undefined }

async function call<T>(url: string, { headers, ...init }: RequestInit & { readonly headers?: Readonly<Record<string, string>> }): Promise<Result<T>> {
  try {
    const response = await fetch(url, { credentials: 'same-origin', headers: { ...headers, [PAGE_ORIGIN_HEADER]: location.origin }, ...init })
    // An answer that is not JSON comes from the channel or a proxy, not from the plugin.
    const answer = await response.json().catch(() => undefined) as Answer<T> | undefined
    if (answer?.success === true) return { ok: true, data: answer.data }
    if (answer?.success === false) return { ok: false, failure: answer.error, data: answer.data }
    return { ok: false, failure: { code: undefined, message: `HTTP ${response.status}` } }
  } catch (failure: unknown) {
    return { ok: false, failure: { code: undefined, message: failure instanceof Error ? failure.message : String(failure) } }
  }
}

/**
 * Read one route.
 * @param path - route path.
 * @param query - query parameters; an undefined one is left out.
 * @returns the data or the failure; never rejects.
 */
export function read<T>(path: string, query: Readonly<Record<string, string | undefined>> = {}): Promise<Result<T>> {
  const given = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined)
  const search = new URLSearchParams(given).toString()
  return call(search === '' ? path : `${path}?${search}`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
}

/**
 * Write to one route. It has no time limit, because loading a Session can take long.
 * @param path - route path.
 * @param body - JSON body.
 * @returns the data or the failure; never rejects.
 */
export function write<T>(path: string, body: object): Promise<Result<T>> {
  return call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}
