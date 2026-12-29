/**
 * Route limits shared by the Host half and the Configure page: the route lookup, the base model
 * behind an account variant, and the rules a set of limits has to satisfy. Pure, no imports.
 *
 * @module dsh-session-autocompact/limits
 */

/** Smallest accepted limit; a lower one leaves no room beside the system prompt and the tools. */
export const MIN_LIMIT_TOKENS = 30_000

/** Reserved model id prefix of `dsh-plugin-subscriptions` account variants. */
export const ACCOUNT_MODEL_PREFIX = '~account:'

/** One exact route and the limit that replaces the global one for it. An alias, so it is assignable to JSON values. */
export type ModelLimit = {
  readonly provider: string
  readonly model: string
  readonly limitTokens: number
}

/**
 * Resolve an account variant `~account:<account>:<model>` (both parts URI-encoded) to its base model.
 * @param model - model id of a request route.
 * @returns the base model id, or `model` unchanged when it is no well-formed account variant.
 */
export function baseModel(model: string): string {
  if (!model.startsWith(ACCOUNT_MODEL_PREFIX)) return model
  const parts = model.slice(ACCOUNT_MODEL_PREFIX.length).split(':')
  const encoded = parts[1]
  if (parts.length !== 2 || encoded === undefined) return model
  try {
    return decodeURIComponent(encoded)
  } catch (_error: unknown) {
    // A malformed escape is no variant of ours; the raw id then finds no override.
    return model
  }
}

/**
 * Resolve the limit of one route.
 * @param limitTokens - the global limit.
 * @param modelLimits - the exact route overrides.
 * @param provider - provider id of the route.
 * @param model - model id of the route, possibly an account variant.
 * @returns the limit in tokens.
 */
export function resolveLimit(
  limitTokens: number,
  modelLimits: readonly ModelLimit[],
  provider: string,
  model: string,
): number {
  const base = baseModel(model)
  return modelLimits.find(entry => entry.provider === provider && entry.model === base)?.limitTokens ?? limitTokens
}

/**
 * Check the rules the field schemas cannot express.
 * @param limitTokens - the global limit.
 * @param modelLimits - the exact route overrides.
 * @param retainTokens - the retained tail every limit has to exceed.
 * @returns the first problem as a sentence, or `undefined` when the values are valid.
 */
export function limitProblem(
  limitTokens: number,
  modelLimits: readonly ModelLimit[],
  retainTokens: number,
): string | undefined {
  if (limitTokens <= retainTokens) {
    return `limitTokens (${String(limitTokens)}) must be greater than retainTokens (${String(retainTokens)})`
  }
  const seen = new Set<string>()
  for (const { provider, model, limitTokens: limit } of modelLimits) {
    // The id embeds an account name, and this value lands in a public profile patch.
    if (model.startsWith(ACCOUNT_MODEL_PREFIX)) {
      return `modelLimits: provider "${provider}" names a per-account model id; use the base model id`
    }
    const key = JSON.stringify([provider, model])
    if (seen.has(key)) return `modelLimits: duplicate route ${provider}/${model}`
    seen.add(key)
    if (limit <= retainTokens) {
      return `modelLimits: limit of ${provider}/${model} (${String(limit)}) must be greater than retainTokens (${String(retainTokens)})`
    }
  }
  return undefined
}
