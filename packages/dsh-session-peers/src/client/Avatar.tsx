/**
 * Avatars: a circle for the Human, and for every agent a square whose hue follows from its Session id.
 * They are decorative, because the name always stands next to them or labels the group.
 *
 * @module dsh-session-peers/client/Avatar
 */

import type { CSSProperties } from 'react'
import type { Activity, Author } from '../types.ts'
import { nameOf, useUi } from './ui.tsx'

/** Authors shown in a group; the rest becomes a number. */
const MAX_IN_GROUP = 5

function hueOf(id: string): number {
  let hash = 0x811c9dc5
  for (const char of id) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193)
  return (hash >>> 0) % 360
}

/** Two characters always: one letter would stand for several agents. */
function initialsOf(title: string): string {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? []
  const [first = '', second] = words
  const letters = second === undefined ? [...first].slice(0, 2) : [[...first][0], [...second][0]]
  return letters.join('').toUpperCase().padEnd(2, '·')
}

/**
 * Render one avatar.
 * @param props.who - the agent or the Human.
 * @param props.size - edge in pixels.
 * @param props.activity - adds the dot of this state.
 * @returns the avatar.
 */
export function Avatar({ who, size = 28, activity }: {
  readonly who: Author
  readonly size?: number
  readonly activity?: Activity | undefined
}) {
  const { t } = useUi()
  const name = nameOf(t, who)
  const style = {
    '--dsh-session-peers-size': `${size}px`,
    ...who.kind === 'human' ? {} : { '--dsh-session-peers-hue': hueOf(who.id) },
  } as CSSProperties
  return (
    <span
      className={who.kind === 'human' ? 'dsh-session-peers-avatar dsh-session-peers-avatar-human' : 'dsh-session-peers-avatar'}
      style={style}
      title={name}
      data-activity={activity}
      aria-hidden="true"
    >{who.kind === 'human' ? t('youInitials') : initialsOf(name)}</span>
  )
}

/**
 * Render several avatars next to each other, never on top of each other.
 * @param props.authors - who takes part.
 * @param props.size - edge in pixels.
 * @returns the group, labelled with all names.
 */
export function Avatars({ authors, size = 22 }: { readonly authors: readonly Author[]; readonly size?: number }) {
  const { t } = useUi()
  const hidden = authors.length - MAX_IN_GROUP
  return (
    <span className="dsh-session-peers-avatars" role="img" aria-label={authors.map(author => nameOf(t, author)).join(', ')}>
      {authors.slice(0, MAX_IN_GROUP).map(author => (
        <Avatar key={author.kind === 'human' ? 'human' : author.id} who={author} size={size} />
      ))}
      {hidden > 0 ? <small>+{hidden}</small> : null}
    </span>
  )
}
