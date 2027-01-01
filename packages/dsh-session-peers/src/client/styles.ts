/**
 * Stylesheet of the popup and the configuration page. Only `--dsw-alias-*` theme tokens.
 *
 * @module dsh-session-peers/client/styles
 */

const STYLE_ID = 'dsh-session-peers-styles'

const CSS = `
.dsh-session-peers-dialog { width: min(640px, 100%); max-height: 100%; }
.dsh-session-peers-content { min-height: 0; overflow-y: auto; }
.dsh-session-peers-body { display: flex; flex-direction: column; gap: 12px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-body p { margin: 0; }
.dsh-session-peers-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; margin: 0; }
.dsh-session-peers-facts dt { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-facts dd { margin: 0; overflow-wrap: anywhere; }
.dsh-session-peers-facts strong { font-weight: 500; }
.dsh-session-peers-id { display: block; font-size: 12px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsh-session-peers-line { display: block; }
.dsh-session-peers-messages { display: flex; flex-direction: column; gap: 8px; max-height: 40vh; overflow-y: auto; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.dsh-session-peers-kind { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-text { margin: 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-session-peers-message + .dsh-session-peers-message { padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-session-peers-notice { color: var(--dsw-alias-state-warn-primary); }
.dsh-session-peers-error { margin: 0; font-size: 13px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.dsh-session-peers-waiting { position: absolute; right: 16px; bottom: 16px; }
.dsh-session-peers-page { display: flex; flex-direction: column; gap: 18px; }
.dsh-session-peers-row { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
.dsh-session-peers-label { margin: 0; font-size: 13px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-hint { margin: 0; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-number { display: flex; flex: none; align-items: center; gap: 8px; width: 200px; }
`

/**
 * Install the stylesheet, replacing the one a hot reload left behind.
 * @returns the disposer removing it.
 */
export function installStyles(): () => void {
  document.getElementById(STYLE_ID)?.remove()
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = CSS
  document.head.append(element)
  return () => { element.remove() }
}
