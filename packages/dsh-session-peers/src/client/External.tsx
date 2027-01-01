/**
 * The mark of everything that comes from outside DSH: one colour, one icon and one badge on every surface.
 *
 * @module dsh-session-peers/client/External
 */

import type { ComponentType, CSSProperties } from 'react'
import { IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ExternalReach } from '../types.ts'
import { ComputerIcon, OutsideIcon } from './icons.tsx'
import type { PeersLocaleKey } from './locales.ts'
import type { Translate } from './ui.tsx'

/** From where a key works, and the way a message came. */
export const VIA = {
  this_machine: { Icon: ComputerIcon, name: 'thisComputer', sent: 'sentHere' },
  internet: { Icon: IconGlobeOutlineRegular, name: 'internet', sent: 'sentInternet' },
} as const satisfies Record<ExternalReach, { Icon: ComponentType<IconProps>; name: PeersLocaleKey; sent: PeersLocaleKey }>

/**
 * Render what stands where an agent has its avatar.
 * @param props.size - edge in pixels.
 * @param props.Icon - another glyph in the same frame.
 * @returns the decorative mark.
 */
export function Outside({ size, Icon = OutsideIcon }: { readonly size: number; readonly Icon?: ComponentType<IconProps> }) {
  return (
    <span className="dsh-session-peers-outside" style={{ '--dsh-session-peers-size': `${size}px` } as CSSProperties} aria-hidden="true">
      <Icon size={Math.round(size * 0.55)} />
    </span>
  )
}

/**
 * Render the badge.
 * @param props.t - translator.
 * @returns the badge.
 */
export function ExternalTag({ t }: { readonly t: Translate }) {
  return <span className="dsh-session-peers-tag" data-tone="external">{t('external')}</span>
}
