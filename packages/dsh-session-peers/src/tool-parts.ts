/**
 * What the tools of both tool modules share.
 *
 * @module dsh-session-peers/tool-parts
 */

import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { Briefs } from './brief.ts'
import type { Eligibility } from './eligibility.ts'
import type { Externals } from './external.ts'
import type { Outbox } from './outbox.ts'
import type { PeerStates } from './state.ts'
import type { Store } from './store.ts'
import type { Threads } from './threads.ts'
import type { Touches } from './touches.ts'

/** Part of every result of a sending tool: the model reads it when it decides what to do next. */
export const NEXT = 'Do not wait and do not call `wait_agent`: it does not receive this answer. Go on with your own work or end your turn; the answer comes to you by itself as a new message.' as const

/** What the tools work with. */
export interface ToolDeps {
  readonly eligibility: Eligibility
  readonly briefs: Briefs
  readonly outbox: Outbox
  readonly store: Store
  readonly threads: Threads
  readonly touches: Touches
  readonly states: PeerStates
  readonly externals: Externals
}

/** Schema of a text that can be unknown. */
export const nullableText = { oneOf: [{ type: 'string' }, { type: 'null' }], required: true } as const

/**
 * Read an optional whole number within bounds.
 * @param name - parameter name for the refusal.
 * @param value - what the model wrote.
 * @param fallback - value when it is absent.
 * @param max - largest allowed value.
 * @returns the number.
 */
export function count(name: string, value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback
  if (Number.isInteger(value) && value >= 1 && value <= max) return value
  throw new ToolArgsError([`${name} must be a whole number from 1 to ${max}`])
}
