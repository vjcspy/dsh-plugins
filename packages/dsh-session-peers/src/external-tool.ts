/**
 * The tool that makes a one-time key for a tool outside DSH.
 *
 * @module dsh-session-peers/external-tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { PeersError } from './eligibility.ts'
import type { ToolDeps } from './tool-parts.ts'

const NEXT_STEP = 'Put the whole prompt unchanged at the end of the text that you write for the other tool. Then go on with your own work or end your turn: the report comes to you by itself as a new message. Do not wait for it, and do not show or store the key anywhere else.' as const

/**
 * Register the tool.
 * @param ctx - plugin context that owns it.
 * @param tools - the registry of the plugin.
 * @param deps - the modules the tool calls.
 */
export function registerExternalTool(ctx: Context, tools: AgentToolRegistry, { eligibility, states, externals }: ToolDeps): void {
  ctx.effect(() => tools.register(defineTool({
    name: 'session_external_key',
    host: 'independent',
    description: 'Make a one-time key for a tool outside this DSH host, for example another coding agent on the command line, so that it can send you one report when it has finished. Returns a block of text for the prompt of that tool, with the key and the command in it. One key is for one message into this Session; you cannot answer it.',
    parameters: {
      name: { type: 'string', required: true, description: 'What the key is for, at most 80 characters, for example "Apply report". The Human sees it with the message.' },
      valid_hours: { type: 'integer', description: 'How long the key is valid, 1 to 168. Defaults to 24.' },
      reach: {
        type: 'string', enum: ['this_machine', 'internet'],
        description: '"this_machine": only tools on the computer that runs DSH. "internet": also other computers, through the public address; use it only when the other tool runs elsewhere. Defaults to "this_machine".',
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
    presentCall: args => ({ card: 'generic', kind: 'other', title: 'Make a one-time key', rawInput: args.name, content: [] }),
    async execute(args, exec) {
      const caller = eligibility.caller(exec.agent)
      const reach = args.reach ?? 'this_machine'
      if (reach === 'internet' && states.of(caller.session).externalSinceHuman) {
        // Otherwise somebody on the internet could turn one key into lasting access.
        throw new PeersError(
          'an external message came into this Session and the Human has written nothing here since then, so only a key with the reach this_machine is possible. The Human must write into this Session first, or make an "Internet" key himself in Agent Threads',
          'EXTERNAL_MESSAGE',
        )
      }
      const { key, prompt } = await externals.create(
        { sessionId: caller.id, name: args.name, validHours: args.valid_hours ?? 24, reach, createdBy: 'agent' }, exec.signal,
      )
      return { prompt, valid_until: new Date(key.expiresAt).toISOString(), next: NEXT_STEP }
    },
  })), 'dsh-session-peers: session_external_key')
}
