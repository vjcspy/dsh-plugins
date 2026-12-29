/**
 * The page's draft model and its model catalog. Nothing here renders, and the draft functions
 * perform no I/O. The Host validates every write again.
 *
 * @module dsh-session-autocompact/client/autocompact-page-controller
 */

import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import { ACCOUNT_MODEL_PREFIX, MIN_LIMIT_TOKENS } from '../limits.ts'
import type { ModelLimit } from '../limits.ts'

/** A limit below this one gets the page's warning. */
export const LOW_LIMIT_TOKENS = 150_000

/** The fields the page edits, as the Host resolves them. */
export interface AutocompactSettings {
  readonly enabled: boolean
  readonly limitTokens: number
  readonly retainTokens: number
  readonly restore: boolean
  readonly modelLimits: readonly ModelLimit[]
}

/** One staged override; the limit is the text the operator typed. */
export interface DraftRow {
  readonly provider: string
  readonly model: string
  readonly limit: string
}

/** Staged edits. */
export interface AutocompactDraft {
  readonly enabled: boolean
  readonly limitTokens: string
  readonly retainTokens: string
  readonly restore: boolean
  readonly rows: readonly DraftRow[]
}

/** One field operation of the atomic settings write. */
export interface SetOp {
  readonly op: 'set'
  readonly path: string[]
  readonly value: boolean | number | ModelLimit[]
}

/** Copy key of the rule a draft breaks across fields. */
export type DraftProblem = 'problemRetain' | 'problemDuplicate' | 'problemAccount'

function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' ? value : fallback
}

/**
 * Narrow the Host's resolved section.
 * @param value - `form.state.value`, absent before the first accepted section.
 * @returns every field, with the shipped default for a missing one.
 */
export function settingsFrom(value: Record<string, unknown> | undefined): AutocompactSettings {
  return {
    enabled: value?.enabled !== false,
    limitTokens: numberOf(value?.limitTokens, 400_000),
    retainTokens: numberOf(value?.retainTokens, 20_000),
    restore: value?.restore !== false,
    // The Host serves this section through its own schema, so an array holds complete rows.
    modelLimits: Array.isArray(value?.modelLimits) ? value.modelLimits as ModelLimit[] : [],
  }
}

/**
 * Render the Host values as the text the controls show.
 * @param settings - the resolved fields.
 * @returns the matching draft.
 */
export function draftFrom(settings: AutocompactSettings): AutocompactDraft {
  return {
    enabled: settings.enabled,
    limitTokens: String(settings.limitTokens),
    retainTokens: String(settings.retainTokens),
    restore: settings.restore,
    rows: settings.modelLimits.map(({ provider, model, limitTokens }) => ({ provider, model, limit: String(limitTokens) })),
  }
}

/**
 * Parse one numeric field.
 * @param text - the staged text.
 * @param min - smallest accepted value.
 * @returns the whole number, or `undefined` when the text is not one the Host accepts.
 */
export function wholeNumber(text: string, min: number): number | undefined {
  const trimmed = text.trim()
  const parsed = Number(trimmed)
  return /^\d+$/.test(trimmed) && Number.isSafeInteger(parsed) && parsed >= min ? parsed : undefined
}

/**
 * Turn a draft into the values a save would write.
 * @param draft - the staged edits.
 * @returns the settings, or `undefined` while a number is invalid.
 */
export function parseDraft(draft: AutocompactDraft): AutocompactSettings | undefined {
  const limitTokens = wholeNumber(draft.limitTokens, MIN_LIMIT_TOKENS)
  const retainTokens = wholeNumber(draft.retainTokens, 0)
  if (limitTokens === undefined || retainTokens === undefined) return undefined
  const modelLimits: ModelLimit[] = []
  for (const { provider, model, limit } of draft.rows) {
    const parsed = wholeNumber(limit, MIN_LIMIT_TOKENS)
    if (parsed === undefined) return undefined
    modelLimits.push({ provider, model, limitTokens: parsed })
  }
  return { enabled: draft.enabled, limitTokens, retainTokens, restore: draft.restore, modelLimits }
}

/**
 * Find the cross-field rule a set of values breaks; the Host enforces the same rules.
 * @param settings - parsed draft values.
 * @returns the copy key of the problem, or `undefined`.
 */
export function problemOf(settings: AutocompactSettings): DraftProblem | undefined {
  const { limitTokens, modelLimits, retainTokens } = settings
  if (modelLimits.some(entry => entry.model.startsWith(ACCOUNT_MODEL_PREFIX))) return 'problemAccount'
  if (new Set(modelLimits.map(entry => routeKey(entry.provider, entry.model))).size !== modelLimits.length) return 'problemDuplicate'
  return [limitTokens, ...modelLimits.map(entry => entry.limitTokens)].some(limit => limit <= retainTokens) ? 'problemRetain' : undefined
}

/**
 * Build the atomic write of the changed fields. `modelLimits` is always one whole array.
 * @param next - parsed draft values.
 * @param current - the values the Host showed.
 * @returns the operations; empty when nothing changed.
 */
export function pendingOps(next: AutocompactSettings, current: AutocompactSettings): SetOp[] {
  const values = (settings: AutocompactSettings) => ({ ...settings, modelLimits: [...settings.modelLimits] })
  const before = values(current)
  const after = values(next)
  return (Object.keys(after) as (keyof typeof after)[])
    .filter(key => JSON.stringify(after[key]) !== JSON.stringify(before[key]))
    .map(key => ({ op: 'set', path: [key], value: after[key] }))
}

/**
 * Identity of one route; model ids may contain `/`, so the pair is never joined with it.
 * @param provider - provider id.
 * @param model - model id.
 * @returns the key.
 */
export function routeKey(provider: string, model: string): string {
  return JSON.stringify([provider, model])
}

/** What the page knows about the live model list. */
export interface CatalogState {
  readonly status: 'loading' | 'ready' | 'error'
  /** Providers with their base models; per-account variants are left out. */
  readonly groups: ModelCatalog['groups']
  readonly failures: ModelCatalog['failures']
  readonly error: string
}

/** Answer of `remote.models.catalog()`. */
type CatalogResponse =
  | { readonly ok: true; readonly value: ModelCatalog }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

/** Loads the model list the composer picker uses and publishes it to the page. */
export class CatalogStore {
  private state: CatalogState = { status: 'loading', groups: [], failures: [], error: '' }
  private generation = 0
  private readonly listeners = new Set<() => void>()
  private readonly read: () => Promise<CatalogResponse>

  /** @param read - the remote catalog call. */
  constructor(read: () => Promise<CatalogResponse>) {
    this.read = read
  }

  /** @returns the current state; a stable reference until the next change. */
  readonly getSnapshot = (): CatalogState => this.state

  /**
   * Observe state changes.
   * @param listener - called after each change.
   * @returns the disposer.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Reload the list. The last good list stays visible while a reload runs or fails. */
  async refresh(): Promise<void> {
    const generation = ++this.generation
    let next: CatalogState
    try {
      const response = await this.read()
      next = response.ok
        ? {
          status: 'ready',
          groups: response.value.groups.map(group => ({
            ...group, models: group.models.filter(model => !model.id.startsWith(ACCOUNT_MODEL_PREFIX)),
          })),
          failures: response.value.failures,
          error: '',
        }
        : { ...this.state, status: 'error', error: `${response.error.code}: ${response.error.message}` }
    } catch (error: unknown) {
      next = { ...this.state, status: 'error', error: error instanceof Error ? error.message : String(error) }
    }
    if (generation !== this.generation) return
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }

  /** Ignore a read still in flight and drop every listener. */
  dispose(): void {
    this.generation += 1
    this.listeners.clear()
  }
}
