/**
 * Glyphs of the approved design that `ui-primitives` does not have, drawn like its Regular icons.
 *
 * @module dsh-session-peers/client/icons
 */

import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'

const glyph = (path: string) => function Glyph({ size = 16, className }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <path d={path} strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Threads: the mark of the page, the tab and the sidebar row. */
export const ThreadsIcon = glyph('M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H7l-3 2.7v-2.7a1.6 1.6 0 0 1-1.5-1.7z')
/** A Session was woken. */
export const WokeIcon = glyph('M8.8 2 4 9h3.5L7 14l5-7H8.5z')
/** Opens a place outside this view. */
export const LeaveIcon = glyph('M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.5 3.5l-5 5')
/** A message this agent sent. */
export const SentIcon = glyph('M4.5 11.5l7-7M6 4.5h5.5V10')
/** A message this agent received. */
export const ReceivedIcon = glyph('M11.5 4.5l-7 7M10 11.5H4.5V6')
/** Files. */
export const FileIcon = glyph('M4 2.5h5l3 3v8H4zM9 2.5v3h3')
