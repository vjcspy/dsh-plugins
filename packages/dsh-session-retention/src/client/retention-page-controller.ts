/**
 * The draft of the page: what the Host says, what the Human typed, and the operations that carry one into
 * the other. Nothing here performs I/O.
 *
 * The page writes only through the form that the Plugins panel hands it. The Host validates again.
 *
 * @module dsh-session-retention/client/retention-page-controller
 */

import type { Settings } from '../types.ts'

/** The fields in display order. */
export const FIELD_KEYS = ['autoSweep', 'archiveAfterDays', 'deleteAfterDays'] as const

/** One field. */
export type FieldKey = typeof FIELD_KEYS[number]

/** The shipped policy; also the fallback for a value the Host omits. */
const DEFAULTS: Settings = { autoSweep: true, archiveAfterDays: 7, deleteAfterDays: 14 }

/** Inclusive bounds of the number fields, as in the Host schema. */
const BOUNDS = { archiveAfterDays: { min: 1, max: 3650 }, deleteAfterDays: { min: 2, max: 3650 } } as const

/** The staged text, one entry per field. An empty text resets the field to the profile value. */
export type RetentionDraft = Record<FieldKey, string>

/** One field operation, spelled structurally so this half needs no Host settings package. */
export type RetentionPathOp =
  | { readonly op: 'set'; readonly path: string[]; readonly value: boolean | number }
  | { readonly op: 'unset'; readonly path: string[] }

function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Resolve the Host snapshot into the fields the page edits.
 * @param value - `form.state.value`, absent before the first accepted section.
 * @returns every field, with the shipped value for anything missing.
 */
export function settingsFrom(value: Record<string, unknown> | undefined): Settings {
  return {
    autoSweep: typeof value?.autoSweep === 'boolean' ? value.autoSweep : DEFAULTS.autoSweep,
    archiveAfterDays: numberOf(value?.archiveAfterDays, DEFAULTS.archiveAfterDays),
    deleteAfterDays: numberOf(value?.deleteAfterDays, DEFAULTS.deleteAfterDays),
  }
}

/**
 * Which fields the user layer overrides. Presence counts, not equality with the profile value.
 * @param user - `form.state.user`.
 * @returns the overridden field names.
 */
export function overriddenFields(user: unknown): ReadonlySet<FieldKey> {
  if (typeof user !== 'object' || user === null) return new Set<FieldKey>()
  return new Set(FIELD_KEYS.filter(key => Object.hasOwn(user, key)))
}

/**
 * Render the settings as the text their controls show.
 * @param settings - the resolved settings.
 * @returns one string per field.
 */
export function draftFrom(settings: Settings): RetentionDraft {
  return {
    autoSweep: String(settings.autoSweep),
    archiveAfterDays: String(settings.archiveAfterDays),
    deleteAfterDays: String(settings.deleteAfterDays),
  }
}

function daysOf(text: string, key: keyof typeof BOUNDS): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return DEFAULTS[key]
  const days = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
  return days >= BOUNDS[key].min && days <= BOUNDS[key].max ? days : undefined
}

/**
 * Which staged fields must not be saved.
 * @param draft - the staged text.
 * @returns `range` for a number outside its bounds, `order` when a chat would be deleted before it is archived.
 */
export function invalidFields(draft: RetentionDraft): ReadonlyMap<FieldKey, 'range' | 'order'> {
  const invalid = new Map<FieldKey, 'range' | 'order'>()
  const archive = daysOf(draft.archiveAfterDays, 'archiveAfterDays')
  const remove = daysOf(draft.deleteAfterDays, 'deleteAfterDays')
  if (archive === undefined) invalid.set('archiveAfterDays', 'range')
  if (remove === undefined) invalid.set('deleteAfterDays', 'range')
  if (archive !== undefined && remove !== undefined && remove <= archive) invalid.set('deleteAfterDays', 'order')
  return invalid
}

/**
 * Turn the staged draft into the one atomic write the page submits. Untouched fields are left out.
 * @param draft - the staged text, without invalid fields.
 * @param baseline - the settings the snapshot showed.
 * @returns the operations; empty when nothing changed.
 */
export function pendingOps(draft: RetentionDraft, baseline: Settings): readonly RetentionPathOp[] {
  const current = draftFrom(baseline)
  return FIELD_KEYS.flatMap((key): RetentionPathOp[] => {
    const text = draft[key].trim()
    if (text === current[key]) return []
    if (text === '') return [{ op: 'unset', path: [key] }]
    return [{ op: 'set', path: [key], value: key === 'autoSweep' ? text === 'true' : Number(text) }]
  })
}

/**
 * Render a byte count.
 * @param bytes - the count to render.
 * @returns the rendered size, such as `394 MB`.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const rendered = value >= 10 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10
  return `${String(rendered)} ${units[unit] ?? 'B'}`
}
