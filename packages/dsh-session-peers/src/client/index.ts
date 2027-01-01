/**
 * Browser half: the consent popup on every page, and the row's configuration page.
 *
 * Every contribution is a Cordis effect, so a hot unload removes them together. The popup takes all
 * its data from the plugin's own route: a Session-scoped remote call would load the target.
 *
 * @module dsh-session-peers/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the `ctx.locale`, `ctx.configForms`, `plugins.row.config`, `shell.overlay` and
// `ctx.slots` declarations.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { ConfigurePage } from './ConfigurePage.tsx'
import { en, zh } from './locales.ts'
import type { PeersLocaleKey } from './locales.ts'
import { RequestsStore } from './requests-store.ts'
import { createRequestModal, LOCALE_NAMESPACE } from './RequestModal.tsx'
import { installStyles } from './styles.ts'

export type { ConfigurePageProps } from './ConfigurePage.tsx'
export type { PeersLocaleKey } from './locales.ts'
export type { RequestModalProps } from './RequestModal.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Copy of the popup and the configuration page. */
    dshSessionPeers: PeersLocaleKey
  }
}

/** Services this half reads. */
export const inject = ['slots', 'locale', 'configForms']

/** Package name and row id; the row id is also the settings namespace. */
const PLUGIN_ID = 'dsh-session-peers'

/**
 * Register the dictionaries, the stylesheet, the popup and the configuration page.
 * @param ctx - browser-side plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), `${PLUGIN_ID}: dictionaries`)
  ctx.effect(() => installStyles(), `${PLUGIN_ID}: styles`)
  const store = new RequestsStore()
  ctx.effect(() => store.start(), `${PLUGIN_ID}: requests`)
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: `${PLUGIN_ID}.request`, locale: LOCALE_NAMESPACE,
  }, createRequestModal(store))), `${PLUGIN_ID}: popup`)
  ctx.effect(
    () => ctx.configForms.whileServed([PLUGIN_ID], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
      name: 'plugins.row.config',
      key: `${PLUGIN_ID}#${PLUGIN_ID}`,
      locale: LOCALE_NAMESPACE,
    }, ConfigurePage))),
    `${PLUGIN_ID}: page`,
  )
}
