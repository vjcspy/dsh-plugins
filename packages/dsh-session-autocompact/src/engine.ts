/**
 * Private compaction engine: core's transaction with this plugin's summary request.
 *
 * `BasicCompactionEngine` keeps the lock, the stability and shrink checks, the log records and the
 * UI events; only its documented `summarize()` hook is replaced. The plugin mounts the engine with
 * `auto: false` in an isolated `compaction` scope, so it never becomes the shared service.
 *
 * @module dsh-session-autocompact/engine
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { BlockAssembler, contentHasImage, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  ContentBlock, FinishReason, GenerateOptions, RequestMessage, RequestUserInput, TokenUsage, ToolSchema,
} from '@deepseek-ai/dsh-llm'
import { estimateContent, estimateToolsTokens, ROLE_OVERHEAD } from '@deepseek-ai/dsh-token-meter/estimate'
import { CHECKPOINT_INSTRUCTION } from './instruction.ts'

/** Smallest output cap worth sending; reasoning tokens count against it. */
const MIN_OUTPUT_TOKENS = 8192

/** Largest part of the free room left unused to absorb an underestimated input. */
const MAX_MARGIN_TOKENS = 32_768

/** Replayed conversation prefix core hands to `summarize()`. */
interface SummaryInput {
  readonly tools?: readonly ToolSchema[]
  readonly messages: readonly RequestMessage[]
}

/** Summary and the exact call that produced it, as core records them. */
interface CheckpointSummary {
  summary: ContentBlock[]
  rawOutput: ContentBlock[]
  llmStreamCall: true
  provider: string
  model: string
  maxTokens: number
  usage?: TokenUsage
}

/**
 * Map every finish except a complete answer to an error; core then closes the transaction and
 * leaves the surface unchanged.
 */
function assertComplete(finish: FinishReason): void {
  switch (finish.kind) {
    case 'stop':
      return
    case 'error':
    case 'aborted':
      throw LlmError.fromFailure(finish.failure)
    default:
      throw new Error(`the summary request finished with "${finish.kind}" instead of a complete checkpoint`)
  }
}

/** Compaction engine whose summary uses this plugin's instruction, output cap and the Session's own effort. */
export class CheckpointEngine extends BasicCompactionEngine {
  protected override async summarize(
    input: SummaryInput,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<CheckpointSummary> {
    const { llm, tokenMeter } = this.ctx
    const { session } = agent
    const header = session.requestHeader()
    if (header === undefined) throw new Error('no request header names a route for the summary')
    const { provider, model, reasoningEffort } = header.config
    const info = await llm.resolveModelInfo(provider, model, signal)

    const instruction: RequestUserInput = { role: 'user', content: [{ type: 'text', text: CHECKPOINT_INSTRUCTION }] }
    const contextWindow = info.context?.contextWindow
    if (contextWindow === undefined) throw new Error(`${provider}/${model} declares no context window`)
    // The heuristic prices text only. What the provider reported above it, and the visual price of
    // retained images, is part of the same input, so both are added in full.
    const measured = tokenMeter.measure(session, header)
    // A request-only user input is no `Message`; the second branch is `estimateMessage()`'s own formula.
    const inputTokens = input.messages.reduce((total, message) => total + (message.role === 'system'
      ? tokenMeter.estimateMessage(message)
      : estimateContent(message.content) + ROLE_OVERHEAD), 0)
      + Math.max(estimateToolsTokens(header), measured.totalTokens - measured.surfaceTokens)
      + measured.nodes.reduce((total, node) => total + Math.max(0, node.tokens - node.heuristicTokens), 0)
      + estimateContent(instruction.content) + ROLE_OVERHEAD
    const room = contextWindow - inputTokens
    const maxTokens = Math.floor(Math.min(this.config.maxTokens, room - Math.min(MAX_MARGIN_TOKENS, room / 4)))
    if (maxTokens < MIN_OUTPUT_TOKENS) {
      throw new Error(
        `the summary input of about ${String(inputTokens)} tokens leaves fewer than ${String(MIN_OUTPUT_TOKENS)} output tokens `
        + `in the ${String(contextWindow)}-token window of ${provider}/${model}`,
      )
    }

    const options: GenerateOptions = {
      provider,
      model,
      messages: [...input.messages, instruction],
      toolHistory: session.toolHistory(),
      ...input.tools === undefined ? {} : { tools: [...input.tools] },
      maxTokens,
      // The same effort as the conversation keeps the request parameters equal to the cached request.
      ...reasoningEffort !== undefined && info.reasoning?.efforts.some(effort => effort.id === reasoningEffort) === true
        ? { reasoningEffort }
        : {},
      sessionId: session.id,
      purpose: 'compaction',
      ...signal === undefined ? {} : { signal },
    }
    const assembler = new BlockAssembler()
    for await (const chunk of llm.stream(options)) assembler.push(chunk)
    assertComplete(assembler.finish)

    const rawOutput = assembler.blocks()
    if (contentHasImage(rawOutput)) throw new LlmError('a checkpoint cannot contain image output', 'UNSUPPORTED_CONTENT')
    const summary = rawOutput.filter(block => block.type === 'text')
    if (!summary.some(block => block.text.trim().length > 0)) throw new Error('the summary request produced no text')
    return {
      summary,
      rawOutput,
      llmStreamCall: true,
      provider,
      model,
      maxTokens,
      ...assembler.usage === undefined ? {} : { usage: assembler.usage },
    }
  }
}
