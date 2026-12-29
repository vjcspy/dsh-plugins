/**
 * Bounded Session projection of everything a restore message can quote.
 *
 * The fold runs synchronously over committed events, holds plain JSON of bounded size and never
 * reads the log. It must not throw: a throwing transition stops the projection for that Session, so
 * every parse of model or tool JSON is guarded.
 *
 * An anchor's `node` is the surface node that carries its content. For a user message that is the
 * message itself; for a tool call it is the calling assistant message, because a compaction only
 * ever removes a call together with its result. The anchor needs restoring once that node has left
 * the surface.
 *
 * @module dsh-session-autocompact/anchors
 */

import { z } from 'zod'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import { estimateMessage } from '@deepseek-ai/dsh-token-meter/estimate'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
// Type-only: the `compaction/*`, `todo/write` and `tool/ptc-dispatch` `SessionEventMap` members.
import type {} from '@deepseek-ai/dsh-compaction/types'
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/types'
import type {} from '@deepseek-ai/dsh-tool-todo'
import { RESTORE_KIND } from './message-source.ts'

/** Source kind of the rules snapshot `dsh-project-context` delivers. */
export const RULES_KIND = 'project-rules'

/** Characters per token of the token meter's fixed heuristic. */
const CHARS_PER_TOKEN = 4

const MAX_PROMPT_TOKENS = 4000
const MAX_PROMPTS_TOKENS = 20_000
const MAX_BRIEF_TOKENS = 8000
const MAX_ANSWERS = 10
const MAX_ANSWERS_TOKENS = 4000
const MAX_TODO_TOKENS = 2000
const MAX_SKILLS = 20
const MAX_MODIFIED = 60
/** Tool calls waiting for their result; only calls a handler below understands are tracked. */
const MAX_OPEN_CALLS = 100
const MAX_PATH_CHARS = 400

const seq = z.number().int()
const anchor = { node: seq, turn: z.number().int() }
const textAnchor = z.object({ ...anchor, text: z.string() })
const messageAnchor = textAnchor.extend({ id: z.string() })
const promptAnchor = messageAnchor.extend({
  origin: z.enum(['owner', 'caller', 'user-role']),
  /** Label of a caller other than the owner; empty otherwise. */
  caller: z.string(),
})
const openCall = z.object({
  ...anchor,
  kind: z.enum(['modified', 'skills', 'question']),
  /** Paths or skill names; unused by a question. */
  values: z.array(z.string()),
  /** Question id and text pairs; unused by the other kinds. */
  questions: z.array(z.tuple([z.string(), z.string()])),
})

const anchorStateSchema = z.object({
  /** Events before this offset belong to the parent of a delegated or side Session. */
  ignoreBefore: z.number().int(),
  /** Creator of this Session; the only sender whose first message is a delegation brief. */
  parentSession: z.string().nullable(),
  turn: z.number().int(),
  lastAssistant: seq,
  /** Tool results were appended after the newest assistant message of the open turn. */
  toolResultsPending: z.boolean(),
  /** The newest compaction's summary record, until its checkpoint message follows. */
  summary: z.object({ compactionId: z.string(), shadowedTokens: z.number() }).nullable(),
  /** The newest checkpoint; `freedTokens` is 0 when the log holds no evidence for it. */
  checkpoint: z.object({ compactionId: z.string(), freedTokens: z.number() }).nullable(),
  answersSince: z.number().int(),
  /** Compaction of the newest restore message. */
  restoredId: z.string().nullable(),
  rules: z.object({ ...anchor, cleared: z.boolean() }).nullable(),
  prompts: z.array(promptAnchor),
  brief: messageAnchor.nullable(),
  answers: z.array(textAnchor),
  todos: textAnchor.nullable(),
  skills: z.array(textAnchor),
  modified: z.array(textAnchor),
  calls: z.record(z.string(), openCall),
})

/** State of the `dshSessionAutocompact` projection. */
export type AnchorState = z.infer<typeof anchorStateSchema>
/** One retained user-role message. */
export type PromptAnchor = z.infer<typeof promptAnchor>
/** One retained text with its origin turn. */
export type TextAnchor = z.infer<typeof textAnchor>
type OpenCall = z.infer<typeof openCall>
type Settled = Pick<OpenCall, 'kind' | 'node' | 'turn' | 'values' | 'questions'>

function tokensOf(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/** Keep the head and the tail of a text above its token bound, with a marker at the cut. */
function cut(text: string, maxTokens: number): string {
  const maxChars = maxTokens * CHARS_PER_TOKEN
  if (text.length <= maxChars) return text
  const marker = `\n[... ${String(text.length - maxChars)} or more characters cut ...]\n`
  const half = Math.floor((maxChars - marker.length) / 2)
  // A cut inside a surrogate pair would leave a lone half that a provider may refuse.
  const head = text.slice(0, half).replace(/[\uD800-\uDBFF]$/, '')
  const tail = text.slice(-half).replace(/^[\uDC00-\uDFFF]/, '')
  return `${head}${marker}${tail}`
}

/**
 * Join the text blocks of one message.
 * @param content - message content.
 * @returns the text; other block types are left out.
 */
export function textOf(content: readonly ContentBlock[]): string {
  return content.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('\n').trim()
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (_error: unknown) {
    // Malformed model arguments and plain-text results carry nothing to keep.
    return undefined
  }
}

/** Append entries as the newest of a list that holds each text once. */
function pushUnique(entries: readonly TextAnchor[], added: readonly TextAnchor[], max: number): TextAnchor[] {
  const texts = new Set(added.map(entry => entry.text))
  return [...entries.filter(entry => !texts.has(entry.text)), ...added].slice(-max)
}

/** What one tool call would contribute if it succeeds, or `undefined` for a call no anchor uses. */
function describeCall(name: string, input: unknown): Pick<OpenCall, 'kind' | 'values' | 'questions'> | undefined {
  const args = record(input)
  const path = typeof args['file_path'] === 'string' ? args['file_path'] : ''
  const values = (kind: 'modified' | 'skills', found: readonly string[]): ReturnType<typeof describeCall> => {
    const kept = [...new Set(found)].filter(value => value !== '').map(value => value.slice(0, MAX_PATH_CHARS))
    return kept.length === 0 ? undefined : { kind, values: kept.slice(-MAX_MODIFIED), questions: [] }
  }
  switch (name) {
    case 'edit':
    case 'write':
      return values('modified', [path])
    case 'apply_patch': {
      const patch = typeof args['input'] === 'string' ? args['input'] : ''
      const files = patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)
      return values('modified', [...files].map(match => match[1]?.trim() ?? ''))
    }
    case 'skill':
      return values('skills', [typeof args['name'] === 'string' ? args['name'] : ''])
    case 'read':
      return /(?:^|\/)SKILL\.md$/.test(path) ? values('skills', [path]) : undefined
    case 'ask_user_question': {
      const questions = list(args['questions']).map(record).map((question): [string, string] => [
        String(question['id'] ?? ''), cut(String(question['question'] ?? ''), MAX_ANSWERS_TOKENS / MAX_ANSWERS),
      ])
      return questions.length === 0 ? undefined : { kind: 'question', values: [], questions: questions.slice(0, MAX_ANSWERS) }
    }
    default:
      return undefined
  }
}

/** Render the answer batch of one question call, or `undefined` when the text carries none. */
function answersOf(questions: OpenCall['questions'], content: readonly ContentBlock[]): string | undefined {
  const batch = list(record(parseJson(textOf(content)))['answers']).map(record)
  if (batch.length === 0) return undefined
  return batch.map((answer) => {
    const question = questions.find(([id]) => id === answer['id'])?.[1] ?? String(answer['id'] ?? '')
    const given = [...list(answer['selected']).map(String), ...typeof answer['custom'] === 'string' ? [answer['custom']] : []]
    return `Q: ${question}\nA: ${given.length === 0 ? '(skipped, no answer given)' : given.join('; ')}`
  }).join('\n')
}

function addAnswer(state: AnchorState, entry: TextAnchor): AnchorState {
  const answers = [...state.answers, { ...entry, text: cut(entry.text, MAX_ANSWERS_TOKENS) }].slice(-MAX_ANSWERS)
  while (answers.length > 1 && answers.reduce((total, answer) => total + tokensOf(answer.text), 0) > MAX_ANSWERS_TOKENS) answers.shift()
  return { ...state, answers }
}

/** Record a successful tool call. */
function settle(state: AnchorState, call: Settled, content: readonly ContentBlock[]): AnchorState {
  const { node, turn } = call
  const entries = call.values.map(text => ({ node, turn, text }))
  switch (call.kind) {
    case 'modified':
      return { ...state, modified: pushUnique(state.modified, entries, MAX_MODIFIED) }
    case 'skills':
      return { ...state, skills: pushUnique(state.skills, entries, MAX_SKILLS) }
    case 'question': {
      const text = answersOf(call.questions, content)
      return text === undefined ? state : addAnswer(state, { node, turn, text })
    }
  }
}

function withoutCall(state: AnchorState, callId: string): AnchorState {
  const { [callId]: _settled, ...calls } = state.calls
  return { ...state, calls }
}

/** Who submitted a `user`-kind message; `rpcId` marks a prompt sent through the Session API. */
function originOf(source: unknown): Pick<PromptAnchor, 'origin' | 'caller'> {
  const { rpcId, principal } = record(source)
  if (typeof rpcId !== 'string') return { origin: 'user-role', caller: '' }
  if (principal === undefined || record(principal)['kind'] === 'owner') return { origin: 'owner', caller: '' }
  const { kind, actor } = record(principal)
  const { displayName } = record(actor)
  return { origin: 'caller', caller: [kind, displayName].filter(part => typeof part === 'string').join(' ').slice(0, 80) }
}

/** The prompt the bound never evicts: the first of the owner, or without one the first of all others. */
function protectedPrompt(prompts: readonly PromptAnchor[]): PromptAnchor | undefined {
  return prompts.find(prompt => prompt.origin === 'owner') ?? prompts.find(prompt => prompt.origin === 'user-role')
}

function addPrompt(state: AnchorState, message: UserMessage, node: number): AnchorState {
  const text = cut(textOf(message.content), MAX_PROMPT_TOKENS)
  if (text === '') return state
  const added: PromptAnchor = { node, turn: state.turn, id: message.id, text, ...originOf(message.source) }
  const kept = protectedPrompt(state.prompts)
  // The first prompt keeps its place; a repeated later one ("continue") moves to its newest turn.
  if (kept !== undefined && kept.text === text) return state
  const prompts = [...state.prompts.filter(prompt => prompt.text !== text), added]
  while (prompts.reduce((total, prompt) => total + tokensOf(prompt.text), 0) > MAX_PROMPTS_TOKENS) {
    const pinned = protectedPrompt(prompts)
    const oldest = prompts.findIndex(prompt => prompt !== pinned)
    if (oldest === -1) break
    prompts.splice(oldest, 1)
  }
  return { ...state, prompts }
}

function applyUserMessage(state: AnchorState, event: SessionEvent<'user/message'>): AnchorState {
  const message = event.data
  // Read structurally: these kinds belong to packages this plugin does not depend on.
  const source = record(message.source)
  const base = { node: event.seq as number, turn: state.turn }
  switch (source['kind']) {
    case 'user':
      return addPrompt(state, message, event.seq)
    case 'compact-checkpoint': {
      const compactionId = String(source['compactionId'])
      const shadowed = state.summary?.compactionId === compactionId ? state.summary.shadowedTokens : 0
      const freedTokens = Math.max(0, shadowed - estimateMessage(message))
      return { ...state, summary: null, checkpoint: { compactionId, freedTokens }, answersSince: 0 }
    }
    case RESTORE_KIND:
      return { ...state, restoredId: String(source['compactionId']) }
    case RULES_KIND:
      return { ...state, rules: { ...base, cleared: source['cleared'] === true } }
    case 'agent-message':
      return state.brief !== null || state.parentSession === null || source['senderSessionId'] !== state.parentSession
        ? state
        : { ...state, brief: { ...base, id: message.id, text: cut(textOf(message.content), MAX_BRIEF_TOKENS) } }
    case 'user-question-reply': {
      const callId = String(source['callId'])
      const call = state.calls[callId]
      if (call?.kind !== 'question') return state
      return settle(withoutCall(state, callId), { ...call, ...base }, message.content)
    }
    default:
      return state
  }
}

function applyEvent(state: AnchorState, event: SessionEvent): AnchorState {
  switch (event.type) {
    case 'turn/start':
      return { ...state, turn: event.data.turn, toolResultsPending: false }
    case 'turn/end': {
      // Only a question can still settle in a later turn.
      const calls = Object.entries(state.calls).filter(([, call]) => call.kind === 'question')
      return calls.length === Object.keys(state.calls).length ? state : { ...state, calls: Object.fromEntries(calls) }
    }
    case 'assistant/message':
      return { ...state, lastAssistant: event.seq, toolResultsPending: false, answersSince: state.answersSince + 1 }
    case 'tool/call': {
      const call = describeCall(event.data.name, parseJson(event.data.arguments))
      if (call === undefined) return state
      const open = Object.entries(state.calls).slice(1 - MAX_OPEN_CALLS)
      return {
        ...state,
        calls: Object.fromEntries([...open, [event.data.callId, { ...call, node: state.lastAssistant, turn: state.turn }]]),
      }
    }
    case 'tool/result': {
      // A replacement (a pruned or offloaded result) settles nothing new.
      if (event.surfaceOp !== 'append') return state
      const next = { ...state, toolResultsPending: true }
      const { toolCallId, content, isError } = event.data.message
      const call = state.calls[toolCallId]
      if (call === undefined) return next
      if (isError === true || event.data.error !== undefined) return withoutCall(next, toolCallId)
      // An expired foreground wait leaves the question open for a late reply.
      if (call.kind === 'question' && record(parseJson(textOf(content)))['pending'] === true) return next
      return settle(withoutCall(next, toolCallId), call, content)
    }
    case 'tool/ptc-dispatch': {
      if (event.data.isError) return state
      const call = describeCall(event.data.name, event.data.arguments)
      return call === undefined
        ? state
        : settle(state, { ...call, node: state.lastAssistant, turn: state.turn }, event.data.content)
    }
    case 'todo/write': {
      const text = event.data.todos.map(todo => `- [${todo.status}] ${todo.content}`).join('\n')
      return {
        ...state,
        todos: text === '' ? null : { node: state.lastAssistant, turn: state.turn, text: cut(text, MAX_TODO_TOKENS) },
      }
    }
    case 'compaction/summary':
      return {
        ...state,
        summary: { compactionId: event.data.compactionId, shadowedTokens: event.data.shadowedTokenCount },
      }
    case 'user/message':
      return applyUserMessage(state, event)
    default:
      return state
  }
}

/** Host-only projection of the restore anchors and the compact gate's turn position. */
export const anchorProjection: ProjectionDefinition<'dshSessionAutocompact', AnchorState> = {
  key: 'dshSessionAutocompact',
  stateVersion: 1,
  stateSchema: anchorStateSchema,
  init: (header, inheritedEventCount) => ({
    ignoreBefore: header.origin === 'subagent' || header.origin === 'side' ? inheritedEventCount : 0,
    parentSession: header.parentSession ?? null,
    turn: 0,
    lastAssistant: -1,
    toolResultsPending: false,
    summary: null,
    checkpoint: null,
    answersSince: 0,
    restoredId: null,
    rules: null,
    prompts: [],
    brief: null,
    answers: [],
    todos: null,
    skills: [],
    modified: [],
    calls: {},
  }),
  apply: (state, event) => (event.seq < state.ignoreBefore ? state : applyEvent(state, event)),
}
