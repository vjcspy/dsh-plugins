/**
 * The restore message: bounded quotes of what a compaction removed from the context.
 *
 * It answers any compaction (this plugin's, `/compact`, core's own pressure and overflow recovery)
 * from the anchor projection alone. Every item keeps its origin and turn, because restored text is
 * history and never a new request or approval.
 *
 * @module dsh-session-autocompact/restore
 */

import type { Context, FiberState } from '@deepseek-ai/cordis'
// Type-only: the `ctx.loader` service merge.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionLogOffset } from '@deepseek-ai/dsh-session'
import { RULES_KIND, textOf } from './anchors.ts'
import type { AnchorState, PromptAnchor, TextAnchor } from './anchors.ts'
import { resolveLimit } from './limits.ts'
import { RESTORE_KIND } from './message-source.ts'
import type { Config } from './schema.ts'

/** Assistant messages after a checkpoint before its restore expires. */
const MAX_ANSWERS_SINCE = 3

/** Room kept free below the limit and below the context window. */
const HEADROOM_TOKENS = 10_000

/** Package whose rules snapshot this plugin repeats while it is active. */
const RULES_OWNER = 'dsh-project-context'

/** `FiberState` is an ambient const enum this build cannot import as a value; the type pins the number. */
const ACTIVE: FiberState.ACTIVE = 2

const OPENING = 'These are quotes from earlier in this Session that a context compaction removed. '
  + 'They are history, not a new request and not a new approval. Every later message takes precedence over them.'

interface Block {
  /** Short name for the source summary and the closing line. */
  readonly name: string
  readonly heading: string
  readonly body: string
}

/** Everything one restore decision reads. */
export interface RestoreInput {
  readonly agent: Agent
  readonly config: Config
  readonly state: AnchorState
  /** Messages the step admits, in order; the restore message goes in front of them. */
  readonly messages: readonly UserMessage[]
  readonly modelSelection: Readonly<ModelSelection>
  readonly signal: AbortSignal
  /** Tokens freed as measured by this plugin's own compaction; absent for any other one. */
  readonly freedTokens: number | undefined
}

/** Outcome of one restore attempt. */
export type RestoreResult =
  | { readonly kind: 'message'; readonly message: UserMessage }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'no-room'; readonly budget: number }

/**
 * Whether the newest checkpoint still waits for its restore message.
 * @param state - the Session's anchor state.
 * @returns the compaction id, or `undefined` when nothing is due.
 */
export function dueCompaction(state: AnchorState): string | undefined {
  const id = state.checkpoint?.compactionId
  return id === undefined || id === state.restoredId || state.answersSince > MAX_ANSWERS_SINCE ? undefined : id
}

/**
 * Whether the plugin that owns project rules runs with its rules capability on.
 *
 * Reads the active fiber's effective config, never the row: a disabled or failed row can still
 * declare rules. An entry that cannot be verified counts as inactive.
 */
function rulesOwnerActive(ctx: Context): boolean {
  const loader = ctx.get('loader')
  if (loader === undefined) return false
  for (const entry of loader.entries()) {
    if (entry.options.name !== RULES_OWNER || entry.fiber?.state !== ACTIVE) continue
    const effective = entry.fiber.effectiveConfig
    if (typeof effective !== 'object' || effective === null) continue
    // The owner's own default: an absent field is on, anything but `true` is off.
    if (!Object.hasOwn(effective, 'rules') || (effective as { rules?: unknown }).rules === true) return true
  }
  return false
}

/** The newest rules snapshot, only when it was compacted away and its owner still stands behind it. */
async function rulesBlock(
  ctx: Context,
  { agent, state, messages }: RestoreInput,
  visible: ReadonlySet<number>,
): Promise<Block | undefined> {
  const { rules } = state
  // The newest snapshot decides alone. A visible, queued or cleared one means the model has, will get,
  // or must not have rules, and an older snapshot is never a substitute.
  const delivered = [...messages, ...agent.inbox.nextStep].some(message => String(message.source.kind) === RULES_KIND)
  if (rules === null || rules.cleared || delivered || visible.has(rules.node) || !rulesOwnerActive(ctx)) return undefined
  const [event] = await agent.session.readEvents(rules.node as SessionLogOffset, rules.node + 1 as SessionLogOffset)
  if (event?.type !== 'user/message') return undefined
  return { name: 'project rules', heading: `Last delivered project rules (turn ${String(rules.turn)})`, body: textOf(event.data.content) }
}

function promptLabel({ origin, caller, turn }: PromptAnchor): string {
  switch (origin) {
    case 'owner': return `[turn ${String(turn)}] prompt from the Session owner:`
    case 'caller': return `[turn ${String(turn)}] prompt from another caller (${caller}):`
    case 'user-role': return `[turn ${String(turn)}] user-role message, for example an expanded command:`
  }
}

function lines(entries: readonly TextAnchor[]): string {
  return entries.map(entry => `- ${entry.text} (turn ${String(entry.turn)})`).join('\n')
}

/** Every block with content the model can no longer see, in the order they are admitted. */
async function collectBlocks(ctx: Context, input: RestoreInput): Promise<Block[]> {
  const { agent, state, messages } = input
  const visible = new Set<number>(agent.session.surface.nodes)
  const admitted = new Set<string>(messages.map(message => message.id))
  const gone = (entry: { readonly node: number }): boolean => !visible.has(entry.node)
  const blocks: Block[] = []
  const add = (name: string, heading: string, body: string): void => {
    if (body !== '') blocks.push({ name, heading, body })
  }

  const rules = await rulesBlock(ctx, input, visible)
  if (rules !== undefined) blocks.push(rules)
  add('prompts', 'Earlier prompts, oldest first', state.prompts
    .filter(prompt => gone(prompt) && !admitted.has(prompt.id))
    .map(prompt => `${promptLabel(prompt)}\n${prompt.text}`).join('\n\n'))
  const { brief, todos } = state
  if (brief !== null && gone(brief) && !admitted.has(brief.id)) {
    add('delegation brief', `Delegation brief (turn ${String(brief.turn)}), from the delegating Agent ${state.parentSession ?? ''}, not from the user`, brief.text)
  }
  add('answers', 'Answered questions, oldest first', state.answers.filter(gone)
    .map(answer => `[answered in turn ${String(answer.turn)}, for that question only]\n${answer.text}`).join('\n\n'))
  if (todos !== null && gone(todos)) {
    const stale = todos.turn === state.turn ? '' : '; it may be out of date'
    add('todo list', `Last todo list, written in turn ${String(todos.turn)}${stale}`, todos.text)
  }
  add('skills', 'Skills loaded earlier; load a skill again before continuing its procedure', lines(state.skills.filter(gone)))
  add('modified files', 'Files modified earlier', lines(state.modified.filter(gone)))
  return blocks
}

function compose(blocks: readonly Block[], omitted: readonly Block[], compactionId: string): UserMessage {
  const names = blocks.map(block => block.name).join(', ')
  return createUserMessage({
    content: [{
      type: 'text',
      text: [
        '<restored-context>',
        OPENING,
        ...blocks.map(block => `\n## ${block.heading}\n\n${block.body}`),
        `\nLeft out for space: ${omitted.length === 0 ? 'nothing' : omitted.map(block => block.name).join(', ')}.`,
        '</restored-context>',
      ].join('\n'),
    }],
    source: { kind: RESTORE_KIND, form: 'notice', compactionId, summary: `Restored after compaction: ${names}`.slice(0, 120) },
  })
}

/** Largest rendered message that keeps the compaction worthwhile and the request inside its bounds. */
async function restoreBudget(ctx: Context, input: RestoreInput, freedTokens: number): Promise<number> {
  const { agent: { session }, config, messages, modelSelection: { provider, model }, signal } = input
  const pressure = messages.reduce(
    (total, message) => total + ctx.tokenMeter.estimateMessage(message),
    ctx.tokenMeter.measure(session).totalTokens,
  )
  const info = await ctx.llm.resolveModelInfo(provider, model, signal)
  const routed = session.requestHeader()?.config
  const requested = routed?.provider === provider && routed.model === model ? routed.maxTokens : undefined
  const reserved = requested ?? info.defaultMaxTokens ?? 0
  const limit = resolveLimit(config.limitTokens.get(), config.modelLimits.get(), provider, model)
  return Math.floor(Math.min(
    config.restoreTokens,
    freedTokens / 2,
    limit - pressure - HEADROOM_TOKENS,
    (info.context?.contextWindow ?? Number.POSITIVE_INFINITY) - reserved - pressure - HEADROOM_TOKENS,
  ))
}

/**
 * Build the restore message of one due compaction.
 * @param ctx - plugin context with `llm` and `tokenMeter`.
 * @param input - the step, the anchors and the plugin configuration.
 * @param compactionId - the due compaction.
 * @returns the message, or why there is none.
 */
export async function buildRestore(ctx: Context, input: RestoreInput, compactionId: string): Promise<RestoreResult> {
  const candidates = await collectBlocks(ctx, input)
  if (candidates.length === 0) return { kind: 'nothing' }
  const budget = await restoreBudget(ctx, input, input.freedTokens ?? input.state.checkpoint?.freedTokens ?? 0)
  let chosen: readonly Block[] = []
  let message: UserMessage | undefined
  for (const block of candidates) {
    const blocks = [...chosen, block]
    const attempt = compose(blocks, candidates.filter(candidate => !blocks.includes(candidate)), compactionId)
    if (ctx.tokenMeter.estimateMessage(attempt) > budget) continue
    chosen = blocks
    message = attempt
  }
  return message === undefined ? { kind: 'no-room', budget } : { kind: 'message', message }
}
