/**
 * The tool that makes a key for a tool outside DSH.
 *
 * @module dsh-session-peers/external-tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import type { ToolDeps } from './tool-parts.ts'

const NEXT_STEP = 'Add this prompt unchanged to your text for the other tool. Do not wait for the report: it comes to you as a new message. Do not show or store the key elsewhere.' as const

/**
 * Register the tool.
 * @param ctx - plugin context that owns it.
 * @param tools - the registry of the plugin.
 * @param deps - the modules the tool calls.
 */
export function registerExternalTool(ctx: Context, tools: AgentToolRegistry, { eligibility, externals }: ToolDeps): void {
  ctx.effect(() => tools.register(defineTool({
    name: 'session_external_key',
    host: 'independent',
    description: 'Make a key so that a tool outside DSH, for example Claude Code in a terminal, can send reports into this Session. Returns the text to add to its prompt. Never for agents inside DSH: they use session_message or send_message.',
    parameters: {
      name: { type: 'string', required: true, description: 'What it is for, at most 80 characters.' },
      reusable: { type: 'boolean', description: 'true: any number of messages until it expires. Default false: one message.' },
      valid_hours: { type: 'integer', description: 'Whole hours, default 24.' },
      reach: {
        type: 'string', enum: ['this_machine', 'internet'],
        description: '"internet" only if the tool runs on another computer. Default "this_machine".',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          prompt: { type: 'string', required: true },
          valid_until: { type: 'string', required: true },
          next: { type: 'string', const: NEXT_STEP, required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `${value.next}\n\n${value.prompt}` }],
    },
    presentCall: args => ({ card: 'generic', kind: 'other', title: 'Make a key for another tool', rawInput: args.name, content: [] }),
    async execute(args, exec) {
      const caller = eligibility.caller(exec.agent)
      const { key, prompt } = await externals.create(
        {
          sessionId: caller.id, name: args.name, validHours: args.valid_hours ?? 24, reusable: args.reusable ?? false,
          reach: args.reach ?? 'this_machine', createdBy: 'agent',
        },
        exec.signal,
      )
      return { prompt, valid_until: new Date(key.expiresAt).toISOString(), next: NEXT_STEP }
    },
  })), 'dsh-session-peers: session_external_key')
}
