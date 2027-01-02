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
/** A direct message. */
export const DirectIcon = glyph('M2.5 4h11v8h-11zM2.8 4.4 8 8.6l5.2-4.2')
/** A Session was woken. */
export const WokeIcon = glyph('M8.8 2 4 9h3.5L7 14l5-7H8.5z')
/** Opens a place outside this view. */
export const LeaveIcon = glyph('M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.5 3.5l-5 5')
/** A message this agent sent. */
export const SentIcon = glyph('M4.5 11.5l7-7M6 4.5h5.5V10')
/** A message this agent received. */
export const ReceivedIcon = glyph('M11.5 4.5l-7 7M10 11.5H4.5V6')
/** The log of all messages. */
export const LogIcon = glyph('M2.5 4h11M2.5 8h11M2.5 12h7')
/** A post for all agents. */
export const EveryoneIcon = glyph('M2.5 6.5v3h2.3l5.2 3v-9l-5.2 3zM12.3 6a3 3 0 0 1 0 4')
/** From the sender to the receivers. */
export const ToIcon = glyph('M3 8h10M9.5 4.5 13 8l-3.5 3.5')
/** Files. */
export const FileIcon = glyph('M4 2.5h5l3 3v8H4zM9 2.5v3h3')
/** From another Session: its bubble behind, and the message that came in from it. */
export function IncomingIcon({ size = 20, className }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 6.2V4.6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v4.6a2 2 0 0 1-2 2h-.4v2.3l-2.4-2V8.2a2 2 0 0 0-2-2z" fill="currentColor" fillOpacity="0.22" stroke="none" />
      <path d="M8 6.2V4.6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v4.6a2 2 0 0 1-2 2h-.4v2.3l-2.4-2" />
      <path d="M4 6.2h7.2a2 2 0 0 1 2 2v4.9a2 2 0 0 1-2 2H7.4l-3.1 2.5v-2.5H4a2 2 0 0 1-2-2V8.2a2 2 0 0 1 2-2z" />
      <path d="M9.4 8.9l-3.5 3.5M5.9 9.6v2.8h2.8" />
    </svg>
  )
}
/** From a tool outside DSH. */
export const OutsideIcon = glyph('M9 2.5h3A1.5 1.5 0 0 1 13.5 4v8a1.5 1.5 0 0 1-1.5 1.5H9M1.8 8h7.7M6.7 5.2 9.5 8l-2.8 2.8')
/** Keys for tools outside DSH. */
export const KeyIcon = glyph('M5.3 7.9a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6M7.3 8.7 13 3M10.2 5.8l1.9 1.9M12.1 3.9l1.4 1.4')
/** This computer. */
export const ComputerIcon = glyph('M2.5 2.5h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1M5 14.5h6')
