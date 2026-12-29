/**
 * Selection of the surface span one compaction replaces.
 *
 * @module dsh-session-autocompact/range
 */

import { toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction'
import type { Session, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import type { TokenMeter } from '@deepseek-ai/dsh-token-meter'

/** Inclusive surface span, named by its first and last node. */
export interface CompactableRange {
  readonly start: SessionSeq
  readonly end: SessionSeq
}

/**
 * Select from the first non-system node to the newest cut that keeps at least `retainTokens` and
 * splits no tool call from its result.
 * @param session - Session whose current surface is read.
 * @param meter - prices the surface nodes.
 * @param retainTokens - tail kept verbatim, in estimated tokens.
 * @returns the span, or `undefined` when nothing can be compacted.
 */
export async function selectRange(
  session: Session,
  meter: TokenMeter,
  retainTokens: number,
): Promise<CompactableRange | undefined> {
  const head = session.surface.nodes[0]
  if (head === undefined) return undefined
  const [headEvent] = await session.readEvents(head as number as SessionLogOffset, head + 1 as SessionLogOffset)
  // The system prompt is always node 0 and never part of a compaction.
  const first = headEvent?.type === 'system/message' ? 1 : 0

  // Read after the only await, so the prices describe the surface the cut is made in.
  const { nodes } = meter.measure(session)
  let keepFrom = nodes.length
  let kept = 0
  while (keepFrom > first && (kept < retainTokens || keepFrom === nodes.length)) {
    keepFrom -= 1
    kept += nodes[keepFrom]?.tokens ?? 0
  }
  while (keepFrom > first) {
    const node = nodes[keepFrom]
    if (node !== undefined && toolPairingBalancedBefore(session, node.seq)) break
    keepFrom -= 1
  }
  const start = nodes[first]
  const end = nodes[keepFrom - 1]
  if (keepFrom <= first || start === undefined || end === undefined) return undefined
  return { start: start.seq, end: end.seq }
}
