/**
 * The last messages of one Session, as text. It reads the current model surface, which needs no
 * resume and carries the time of each message.
 *
 * @module dsh-session-peers/peek
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-query'

/** Who wrote a message. */
export type PeekRole = 'human' | 'other_agent' | 'external' | 'assistant'

/** One message of the result. */
export interface PeekMessage {
  readonly role: PeekRole
  readonly time: string
  readonly text: string
}

const MESSAGE_LIMIT = 2_000
const TOTAL_LIMIT = 16_000

const ROLE_OF_SOURCE: Readonly<Record<string, PeekRole>> = {
  'user': 'human', 'agent-message': 'other_agent', 'external-message': 'external',
}

/**
 * @param text - text to bound.
 * @param limit - maximum length of the result.
 * @returns the text, with a mark at its end when it was cut.
 */
export function cut(text: string, limit: number): string {
  if (text.length <= limit) return text
  const mark = `… [cut, ${text.length} characters in total]`
  return `${text.slice(0, Math.max(0, limit - mark.length))}${mark}`
}

/**
 * @param text - words of one Session that the plugin carries to another one by itself.
 * @returns the text without the keys for outside tools: a key is meant for the tool it was made for.
 */
export function withoutKeys(text: string): string {
  return text.replace(/dsh1_[\w-]+/gu, 'dsh1_…')
}

/**
 * @param content - blocks of one message.
 * @returns the text among them, see {@link withoutKeys}.
 */
export function textOf(content: readonly { readonly type: string }[]): string {
  return withoutKeys(content
    .flatMap(block => block.type === 'text' && 'text' in block && typeof block.text === 'string' ? [block.text] : [])
    .join('').trim())
}

/**
 * Read the newest messages of a Session without loading it.
 * @param ctx - plugin context.
 * @param id - Session to read.
 * @param count - how many messages to return at most.
 * @returns the messages, oldest first. Reasoning, tool calls, tool results and the context that
 * plugins add are left out.
 */
export async function peek(ctx: Context, id: SessionId, count: number): Promise<PeekMessage[]> {
  const { events } = await ctx.sessionQuery.readSurface(id)
  const messages: PeekMessage[] = []
  let room = TOTAL_LIMIT
  for (const event of events.toReversed()) {
    if (messages.length === count || room <= 0) break
    let role: PeekRole | undefined
    let text = ''
    if (event.type === 'user/message') {
      role = ROLE_OF_SOURCE[event.data.source.kind]
      text = textOf(event.data.content)
    } else if (event.type === 'assistant/message') {
      role = 'assistant'
      text = textOf(event.data.message.content)
    }
    if (role === undefined || text.length === 0) continue
    const shown = cut(text, Math.min(MESSAGE_LIMIT, room))
    room -= shown.length
    messages.push({ role, time: new Date(event.time).toISOString(), text: shown })
  }
  return messages.reverse()
}
