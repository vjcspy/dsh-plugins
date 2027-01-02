/**
 * The route for tools outside DSH, the only one of the plugin without a sign-in: the key in the body is the whole
 * permission. Every status has one meaning for the sender: 200 is stored, 208 is stored before, 400 and 413 mean
 * correct the text, 403 means stop, everything else means try again.
 *
 * @module dsh-session-peers/external-route
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { EXTERNAL_PATH, EXTERNAL_TEXT_LIMIT } from './external.ts'
import type { Externals, PublicAddress } from './external.ts'
import type { Store } from './store.ts'
import type { ExternalSetting } from './types.ts'

/** Above the largest text: 20,000 characters have at most 60,000 bytes in UTF-8. */
const BODY_LIMIT = 64 * 1024
const BODY_TIMEOUT = 10_000
/** Per way, so that the internet cannot block the reports of this machine. */
const MAX_BODIES = 16
const KEY_LINE = /^dsh1_[\w-]{43}$/

/** Headers that a proxy, a CDN or a tunnel adds. One of them means that the request came from elsewhere. */
const FORWARDING_HEADERS = [
  'cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cdn-loop', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto',
  'x-real-ip', 'forwarded', 'true-client-ip', 'via',
] as const

/** Reads one header of a request. */
type Header = (name: string) => string | null | undefined

/** Which way a request came. */
type RequestWay =
  | { readonly kind: 'this_machine' }
  /** `address` only when the request reached the tunnel with HTTPS. */
  | { readonly kind: 'internet'; readonly address: string | null }

/**
 * @param hostname - host name of a URL.
 * @returns whether it always means the machine itself.
 */
export function isLoopbackName(hostname: string): boolean {
  return /^(localhost|\[::1\]|127\.\d+\.\d+\.\d+)$/u.test(hostname)
}

/**
 * Tell a request of this machine from one that came through the public address. A tunnel connects from
 * `127.0.0.1` too, so the headers decide as well, and a doubt counts as public.
 */
function wayOf(header: Header, remoteAddress = ''): RequestWay {
  const host = header('host')?.trim().toLowerCase() ?? ''
  let url: URL | undefined
  if (/^[^\s/\\@?#]+$/u.test(host)) {
    try {
      url = new URL(`https://${host}`)
    } catch {
      // No address at all: it stays unknown, so the request counts as public.
    }
  }
  const isLoopback = url !== undefined && isLoopbackName(url.hostname)
  const isLocalSocket = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/u.test(remoteAddress)
  if (isLoopback && isLocalSocket && FORWARDING_HEADERS.every(name => header(name) == null)) return { kind: 'this_machine' }
  const schemes = [...header('x-forwarded-proto')?.split(',') ?? [], header('cf-visitor')?.match(/"scheme"\s*:\s*"(\w+)"/u)?.[1]]
    .flatMap(scheme => scheme === undefined ? [] : [scheme.trim().toLowerCase()])
  const isSecure = schemes.length > 0 && schemes.every(scheme => scheme === 'https')
  return { kind: 'internet', address: url !== undefined && !isLoopback && isSecure ? url.origin : null }
}

/** One answer for the sender. */
interface Reply {
  readonly status: number
  readonly code?: string
  /** One sentence that says what to do. */
  readonly message?: string
}

const REFUSED: Reply = { status: 403, code: 'KEY_REFUSED', message: 'The key was refused. Do not try again. Tell your user.' }
const TOO_LONG: Reply = {
  status: 413, code: 'TOO_LONG', message: `The text is too long. Shorten it to at most ${EXTERNAL_TEXT_LIMIT} characters and send it again.`,
}

/** Read the whole body, or the reason why not. */
async function readBody(req: IncomingMessage): Promise<Buffer | Reply> {
  if (Number(req.headers['content-length'] ?? 0) > BODY_LIMIT) return TOO_LONG
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve({ status: 408, code: 'TOO_SLOW', message: 'The text did not arrive in 10 seconds. Send it again.' })
    }, BODY_TIMEOUT)
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.byteLength
      if (size <= BODY_LIMIT) chunks.push(chunk)
      else resolve(TOO_LONG)
    })
    req.on('end', () => { resolve(Buffer.concat(chunks)) })
    req.on('error', reject)
    // Also after a complete body, and then the promise is settled already.
    req.on('close', () => {
      clearTimeout(timer)
      reject(new Error('the sender closed the connection'))
    })
  })
}

/** Split a body into the key and the text. */
function partsOf(body: Buffer): { readonly secret: string; readonly text: string } | Reply {
  let content
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    return { status: 400, code: 'NOT_TEXT', message: 'The body is not UTF-8 text. Tell your user.' }
  }
  const end = content.indexOf('\n')
  const secret = (end === -1 ? content : content.slice(0, end)).trim()
  // The line break before the end word of the shell command is not part of the report.
  const text = end === -1 ? '' : content.slice(end + 1).replace(/\r?\n$/u, '')
  if (text.length > EXTERNAL_TEXT_LIMIT) return TOO_LONG
  if (!KEY_LINE.test(secret)) return { status: 400, code: 'NO_KEY', message: 'The first line of the body must be the key alone. Tell your user.' }
  if (text.trim() === '') return { status: 400, code: 'NO_TEXT', message: 'There is no text after the line with the key. Tell your user.' }
  return { secret, text }
}

/** What the route needs. */
export interface ExternalRouteDeps {
  readonly externals: Externals
  readonly store: Store
  /** @returns the setting `externalMessages` now. */
  readonly setting: () => ExternalSetting
}

/**
 * Register the route, and keep it in step with the setting: switched off, it does not exist.
 * @param ctx - plugin context that owns it.
 * @param deps - what it uses.
 */
export function registerExternalRoute(ctx: Context, { externals, store, setting }: ExternalRouteDeps): void {
  const bodies = { this_machine: 0, internet: 0 }
  const answer = async (req: IncomingMessage, log: { text: string; isKnown: boolean }): Promise<Reply> => {
    const header: Header = (name) => {
      const value = req.headers[name]
      return Array.isArray(value) ? value.join(',') : value
    }
    if (req.method !== 'POST') return { status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }
    const way = wayOf(header, req.socket.remoteAddress)
    let from: PublicAddress = null
    if (way.kind === 'internet') {
      if (setting() !== 'internet' || way.address === null || !store.addresses().confirmed.includes(way.address)) return REFUSED
      from = way.address
    }
    if (bodies[way.kind] >= MAX_BODIES) return { status: 503, code: 'BUSY', message: 'DSH is busy. Wait one minute and send the same text again.' }
    bodies[way.kind]++
    let body
    try {
      body = await readBody(req)
    } finally {
      bodies[way.kind]--
    }
    if (!Buffer.isBuffer(body)) return body
    log.text = `${body.byteLength} bytes`
    const parts = partsOf(body)
    if (!('secret' in parts)) return parts
    const receipt = await externals.receive(parts.secret, parts.text, from, AbortSignal.timeout(BODY_TIMEOUT))
    const { status, key } = receipt
    if (key !== undefined) {
      log.text += `, key ${key.id}, Session "${key.session.id}", ${status}`
      log.isKnown = true
    }
    switch (status) {
      case 'stored': return { status: 200 }
      // Only a reusable key can send another message, so only its sender must know that this was none.
      case 'repeated': return { status: key.reusable === undefined ? 200 : 208, code: 'repeated' }
      case 'refused': return REFUSED
      case 'full': return { status: 429, code: 'TOO_MANY_WAITING', message: 'Too many messages wait for the agent. Wait one minute and send the same text again.' }
      case 'not_stored': return { status: 503, code: 'NOT_STORED', message: 'DSH could not store the text. Wait one minute and send the same text again.' }
    }
  }
  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const log = { text: 'no body read', isKnown: false }
    let reply: Reply
    try {
      reply = await answer(req, log)
    } catch (error) {
      if (res.destroyed) return
      ctx.logger.warn('an external message failed', error)
      reply = { status: 503, code: 'NOT_STORED', message: 'DSH could not take the text. Wait one minute and send the same text again.' }
    }
    // Never the key or the text, whatever the result is. Without a known key anybody could fill the log.
    ctx.logger[log.isKnown ? 'info' : 'debug'](`external message: ${reply.status} ${reply.code ?? 'stored'}, ${log.text}`)
    const isStored = reply.status < 300
    res.writeHead(reply.status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...reply.status === 405 ? { allow: 'POST' } : {},
      // The rest of a refused body is not read.
      ...req.complete ? {} : { connection: 'close' },
    })
    res.end(JSON.stringify(isStored
      ? { ok: true, ...reply.code === undefined ? {} : { repeated: true } }
      : { ok: false, error: { code: reply.code, message: reply.message } }))
  }

  let dispose: (() => unknown) | undefined
  const follow = (): void => {
    const isOn = setting() !== 'off'
    if (isOn && dispose === undefined) {
      dispose = ctx.webServer.register({ kind: 'exact', path: EXTERNAL_PATH, auth: 'anonymous', handler })
    } else if (!isOn && dispose !== undefined) {
      dispose()
      dispose = undefined
    }
  }
  ctx.effect(() => {
    follow()
    return () => { dispose?.() }
  }, `dsh-session-peers: ${EXTERNAL_PATH}`)
  ctx.on('loader/volatile-update', follow)
}
