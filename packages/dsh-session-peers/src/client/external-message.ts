/**
 * The place of an external message in the chat: a node of its own, so that it is never one of the closed rows
 * that the core makes of everything that no Human wrote.
 *
 * @module dsh-session-peers/client/external-message
 */

import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { ExternalMessageSource } from '../types.ts'

const KIND = 'external-message' satisfies ExternalMessageSource['kind']

/** What the card shows. All of it is in the log, so it stays right when the key is long gone. */
export interface ExternalMessageData extends Pick<ExternalMessageSource, 'keyId' | 'keyName' | 'via'> {
  readonly time: number
  /** Written outside DSH: untrusted. */
  readonly text: string
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One message that a tool outside DSH sent with a one-time key. */
    'external-message': ExternalMessageData
  }
}

/** The log can be older or newer than this code, so the source is checked and not believed. */
function sourceOf({ data }: SessionEvent<'user/message'>): ExternalMessageSource | undefined {
  const source = data.source as object as Partial<ExternalMessageSource>
  return source.kind === KIND && typeof source.keyId === 'string' && typeof source.keyName === 'string'
    && (source.via === 'this_machine' || source.via === 'internet')
    ? source as ExternalMessageSource
    : undefined
}

/**
 * Claims the message for the chat, as the core does for late answers to its questions.
 *
 * `input` keeps the card outside the folded work of its turn. `exchange` would do that too, but it stands for a
 * message of the Human and folds the turns before it.
 */
export const externalMessageDefinition: ConversationNodeDefinition<ExternalMessageData & { readonly seq: number }> = {
  kind: KIND,
  target: 'chat',
  // Another operation than `append` is a copy for the model alone; the chat already has the original.
  match: event => event.type === 'user/message' && event.surfaceOp === 'append' && sourceOf(event) !== undefined
    ? { id: String(event.data.id), role: 'start', exclusive: true }
    : null,
  start: (_context, { event }) => {
    const source = event.type === 'user/message' ? sourceOf(event) : undefined
    if (event.type !== 'user/message' || source === undefined) throw new Error('dsh-session-peers: an external message needs its source')
    const { keyId, keyName, via } = source
    // The first block is the note of the plugin to the agent; the message follows it.
    const text = event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).slice(1).join('\n\n')
    return { seq: event.seq, time: event.time, keyId, keyName, via, text }
  },
  update: context => context.state,
  buildViewNode: ({ key, id, state, start }) => {
    if (state === undefined) return null
    const { seq, ...data } = state
    return {
      key, id, kind: KIND, target: 'chat', anchorSeq: seq, location: start?.location ?? { kind: 'unresolved' },
      groupTree: 'input', visibility: 'visible', data,
    }
  },
}
