/**
 * Browser half: the row's configuration page on the Plugins panel.
 *
 * The panel gives the row a Configure control once `plugins.row.config` holds an entry keyed
 * `<package name>#<row id>`, and it supplies the Host form for that row id. The model list comes
 * from `remote.models`, refreshed on the events the composer's model picker follows. Every
 * contribution is a Cordis effect, so a hot unload removes them together.
 *
 * @module dsh-session-autocompact/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the `ctx.remote`, `connection/reset`, `ctx.locale`, `ctx.configForms`,
// `plugins.row.config` and `ctx.slots` declarations.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { PAGE_LOCALE_NAMESPACE, createAutocompactPage, installPageStyles } from './AutocompactPage.tsx'
import { CatalogStore } from './autocompact-page-controller.ts'
import { en, zh } from './locales.ts'
import type { AutocompactLocaleKey } from './locales.ts'

export type { AutocompactPageProps } from './AutocompactPage.tsx'
export type { AutocompactLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Session-autocompact page copy. */
    dshSessionAutocompact: AutocompactLocaleKey
  }
}

/** Services this half reads. A `remote:` namespace is read through `remote`, so both are listed. */
export const inject = ['slots', 'locale', 'configForms', 'remote', 'remote:models']

/** Package name and row id; the row id is also the settings namespace. */
const PLUGIN_ID = 'dsh-session-autocompact'

/**
 * Register the dictionaries, the stylesheet, the model list and the configuration page.
 * @param ctx - browser-side plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(PAGE_LOCALE_NAMESPACE, { en, zh }), `${PLUGIN_ID}: dictionaries`)
  ctx.effect(() => installPageStyles(), `${PLUGIN_ID}: styles`)
  const catalog = new CatalogStore(() => ctx.remote.models.catalog())
  ctx.effect(() => () => { catalog.dispose() }, `${PLUGIN_ID}: model list`)
  const refresh = (): void => { void catalog.refresh() }
  for (const event of [
    'llm/adapters-updated', 'llm/models-updated', 'settings/document-updated',
    'credentials/record-updated', 'credentials/reference-updated',
  ] as const) {
    ctx.effect(() => ctx.remote.$on(event, refresh), `${PLUGIN_ID}: ${event}`)
  }
  ctx.on('connection/reset', refresh)
  refresh()
  ctx.effect(
    () => ctx.configForms.whileServed([PLUGIN_ID], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
      name: 'plugins.row.config',
      key: `${PLUGIN_ID}#${PLUGIN_ID}`,
      locale: PAGE_LOCALE_NAMESPACE,
    }, createAutocompactPage(catalog)))),
    `${PLUGIN_ID}: page`,
  )
}
