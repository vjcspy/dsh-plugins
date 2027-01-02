/**
 * The first block of a message from another Session: who writes, and what the receiver has to do. Writer and
 * reader are in one file, and the patterns of the reader are made from the texts of the writer. The browser half
 * uses the reader, so nothing here may need Node or a module of the host.
 *
 * @module dsh-session-peers/envelope
 */

import type { PeerMessage, SessionLabel, ThreadRef } from './types.ts'

/** Characters of a title or a question in the envelope. */
const LABEL_LIMIT = 80

const UNTITLED = 'untitled'

/**
 * @param text - a title, a name or a path that somebody else chose.
 * @param limit - maximum length of the result.
 * @returns one line without control characters.
 */
export function label(text: string, limit = LABEL_LIMIT): string {
  const line = text.replace(/[\p{C}\s]+/gu, ' ').trim()
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line
}

/**
 * @param session - a Session.
 * @returns how a text for a model names it.
 */
export function nameOf(session: SessionLabel): string {
  return `Session ${session.id} ("${label(session.title ?? UNTITLED)}")`
}

/** The texts. Logs contain them since 0.1.0, so a change needs a new form next to the old one. */
const FORMS = {
  threadCopy: (from: string, thread: string) => `${from} ended its turn without a post in your thread ${thread}. These are its last words there, copied automatically: `,
  threadReply: (from: string, thread: string) => `${from} replied in your thread ${thread}: `,
  threadNamed: (from: string, thread: string, threadId: string) => `${from} names you in thread ${thread}. Others see your answer only there: answer with session_thread_post, thread_id "${threadId}": `,
  copy: (from: string, question: string) => `${from} ended its turn without sending you an answer to "${question}". These are its last words there, copied automatically: `,
  question: (from: string, senderId: string) => `${from} asks you a question. It cannot see this conversation. Answer with session_message, kind "answer", session_id "${senderId}": `,
  answer: (from: string) => `${from} answers your question: `,
  info: (from: string) => `${from} informs you, no answer is needed: `,
} as const

/**
 * @param sender - the Session that writes.
 * @param message - what it sends.
 * @returns the first block of the message.
 */
export function envelope(sender: SessionLabel, { kind, copyOf, thread }: PeerMessage): string {
  const from = nameOf(sender)
  if (thread !== undefined) {
    const name = `${thread.id} ("${label(thread.title)}")`
    if (copyOf !== undefined) return FORMS.threadCopy(from, name)
    return thread.targetIs === 'author' ? FORMS.threadReply(from, name) : FORMS.threadNamed(from, name, thread.id)
  }
  if (copyOf !== undefined) return FORMS.copy(from, label(copyOf))
  return kind === 'question' ? FORMS.question(from, sender.id) : FORMS[kind](from)
}

/** What a letter is, as far as its envelope says it. `message`: another tool sent it, which does not say more. */
export type LetterKind = 'question' | 'answer' | 'info' | 'thread' | 'last_words' | 'message'

/** What an envelope says. Titles and the question were cut to 80 characters when it was written. */
export interface LetterHead {
  /** `title` is `null` for a Session without one. */
  readonly sender: SessionLabel
  readonly kind: LetterKind
  /** `isOwn`: the reader of the message started the thread; otherwise a post in it names him. */
  readonly thread: ThreadRef & { readonly isOwn: boolean } | null
  /** Only for `last_words` outside a thread: the question that got no answer. */
  readonly question: string | null
}

const SENDER = String.raw`Session (?<sender>\S+) \("(?<title>.*)"\)`
const THREAD = String.raw`(?<thread>\S+) \("(?<threadTitle>.*)"\)`

/** The whole block up to its fixed end, because a title is free text and can hold the words of another form. */
function pattern(form: (...parts: string[]) => string, ...groups: string[]): RegExp {
  const marks = groups.map((_, at) => `<${at}>`)
  const words = form(...marks).replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)
  return new RegExp(`^${groups.reduce((text, group, at) => text.replace(`<${at}>`, () => group), words)}$`, 'u')
}

const READERS: readonly (readonly [LetterKind, RegExp, isOwn?: boolean])[] = [
  ['last_words', pattern(FORMS.threadCopy, SENDER, THREAD), true],
  ['thread', pattern(FORMS.threadReply, SENDER, THREAD), true],
  ['thread', pattern(FORMS.threadNamed, SENDER, THREAD, String.raw`\k<thread>`), false],
  ['last_words', pattern(FORMS.copy, SENDER, '(?<question>.*)')],
  ['question', pattern(FORMS.question, SENDER, String.raw`\k<sender>`)],
  ['answer', pattern(FORMS.answer, SENDER)],
  ['info', pattern(FORMS.info, SENDER)],
  // The core tool `session_send_message`.
  ['message', /^Session (?<sender>\S+) sent a message: $/u],
]

/**
 * Read an envelope.
 * @param text - a block of a message of the kind `agent-message`.
 * @returns what it says; `undefined` when it is no envelope of a Session.
 */
export function readEnvelope(text: string): LetterHead | undefined {
  for (const [kind, form, isOwn = false] of READERS) {
    const { sender, title = '', thread, threadTitle = '', question = null } = form.exec(text)?.groups ?? {}
    if (sender === undefined) continue
    return {
      sender: { id: sender, title: title === '' || title === UNTITLED ? null : title },
      kind,
      thread: thread === undefined ? null : { id: thread, title: threadTitle, isOwn },
      question,
    }
  }
  return undefined
}
