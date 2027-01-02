/**
 * The place of a message from another Session in the chat: a node of its own instead of the closed row that the core
 * makes of it.
 *
 * @module dsh-session-peers/client/peer-message
 */

import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { readEnvelope } from '../envelope.ts'
import type { LetterHead } from '../envelope.ts'

const KIND = 'peer-message'

/** One letter of a message: who wrote it and what it is, then the words of that agent. */
export interface PeerLetter extends LetterHead {
  /** Written by another agent: untrusted. */
  readonly text: string
}

/** What the card shows. All of it is in the log, so a message from before this version has a card too. */
export interface PeerMessageData {
  readonly time: number
  readonly letters: readonly PeerLetter[]
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One message with a letter of another Session, or several. */
    'peer-message': PeerMessageData
  }
}

/**
 * Read a message that `Delivery.admit` or the core tool `session_send_message` made: pairs of envelope and text.
 *
 * Only the first block of a pair is read as an envelope, because the other one is free text. A message of a subagent
 * has the same source kind and another first block. Whatever does not fit completely stays with the core.
 */
function lettersOf({ data }: SessionEvent<'user/message'>): readonly PeerLetter[] | undefined {
  const source = data.source as { readonly kind?: unknown; readonly senderSessionId?: unknown }
  if (source.kind !== 'agent-message') return undefined
  const texts = data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
  if (texts.length !== data.content.length || texts.length % 2 !== 0) return undefined
  const letters: PeerLetter[] = []
  for (let at = 0; at < texts.length; at += 2) {
    const head = readEnvelope(texts[at] ?? '')
    if (head === undefined) return undefined
    letters.push({ ...head, text: texts[at + 1] ?? '' })
  }
  return letters[0]?.sender.id === source.senderSessionId ? letters : undefined
}

/**
 * Claims the message for the chat. A claim also removes the row of the core, so it is made only for a message that the
 * card can show completely.
 *
 * In the first step of a turn the message is its input. Later, as an urgent message, it stands at `turn`: a later
 * input would keep the work of the whole turn unfolded for good.
 */
export const peerMessageDefinition: ConversationNodeDefinition<PeerMessageData & { readonly seq: number }> = {
  kind: KIND,
  target: 'chat',
  // Another operation than `append` is a copy for the model alone; the chat already has the original.
  match: event => event.type === 'user/message' && event.surfaceOp === 'append' && lettersOf(event) !== undefined
    ? { id: String(event.data.id), role: 'start', exclusive: true }
    : null,
  start: (_context, { event }) => {
    const letters = event.type === 'user/message' ? lettersOf(event) : undefined
    if (letters === undefined) throw new Error('dsh-session-peers: a message from another Session needs its envelope')
    return { seq: event.seq, time: event.time, letters }
  },
  update: context => context.state,
  buildViewNode: ({ key, id, state, start }) => {
    if (state === undefined) return null
    const { seq, ...data } = state
    const location = start?.location ?? { kind: 'unresolved' }
    return {
      key, id, kind: KIND, target: 'chat', anchorSeq: seq, location,
      groupTree: location.kind === 'step' && location.step.step === 1 ? 'input' : 'turn', visibility: 'visible', data,
    }
  },
}
