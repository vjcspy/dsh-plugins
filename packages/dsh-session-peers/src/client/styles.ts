/**
 * Stylesheet of every surface. Only `--dsw-alias-*` theme tokens, with one exception: the hue of an avatar
 * follows from the Session id.
 *
 * The stylesheet of the core comes later in the document. A rule on an element that a core component
 * styles itself therefore needs two classes, and a general rule for elements uses `:where()`, so that it
 * never reaches into a core component.
 *
 * @module dsh-session-peers/client/styles
 */

const STYLE_ID = 'dsh-session-peers-styles'

/**
 * Small text needs 4.5:1. The warn and link tokens have less on their own tint, the error token on the popup and
 * on the warn tint, and the secondary token on a tint upon a selected row; each gets mixed with the text color.
 */
const WARN_TEXT = 'color-mix(in srgb, var(--dsw-alias-state-warn-label) 65%, var(--dsw-alias-label-primary))'
const LINK_TEXT = 'color-mix(in srgb, var(--dsw-alias-link) 80%, var(--dsw-alias-label-primary))'
const MARK_TEXT = 'color-mix(in srgb, var(--dsw-alias-link) 65%, var(--dsw-alias-label-primary))'
const ERROR_TEXT = 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 85%, var(--dsw-alias-label-primary))'
const MUTED_TEXT = 'color-mix(in srgb, var(--dsw-alias-label-secondary) 75%, var(--dsw-alias-label-primary))'
/** From outside DSH, on every surface. */
const OUTSIDE_TEXT = 'color-mix(in srgb, var(--dsw-alias-state-done-primary) 72%, var(--dsw-alias-label-primary))'
const OUTSIDE_TINT = 'color-mix(in srgb, var(--dsw-alias-state-done-primary) 13%, transparent)'
const FOCUS = 'var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))'
const MONO = 'var(--ds-font-family-code)'

const SHARED = `
.dsh-session-peers-dialog.dsh-session-peers-dialog { width: min(640px, 100%); max-height: 100%; }
.dsh-session-peers-content { min-height: 0; overflow-y: auto; }
.dsh-session-peers-dialog-actions { display: flex; flex-direction: row-reverse; gap: 8px; }
.dsh-session-peers-waiting { position: absolute; right: 16px; bottom: 16px; }
.dsh-session-peers-body { display: flex; flex-direction: column; gap: 12px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-body > p { margin: 0; }
.dsh-session-peers-who { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.dsh-session-peers-who b { font-weight: 600; overflow-wrap: anywhere; }
.dsh-session-peers-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-facts dd { margin: 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-id { display: block; font-family: ${MONO}; font-size: 11.5px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-session-peers-line { display: block; }
.dsh-session-peers-messages { display: flex; flex-direction: column; gap: 8px; max-height: 40vh; overflow-y: auto; }
.dsh-session-peers-kind { display: block; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-session-peers-message + .dsh-session-peers-message { padding-top: 8px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-text { min-width: 0; }
.dsh-session-peers-text > div { font-size: 13.5px; line-height: 21px; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-text > div :not(pre) > code { background: var(--dsw-alias-interactive-bg-hover); overflow-wrap: anywhere; }
.dsh-session-peers-notice { color: ${WARN_TEXT}; }
.dsh-session-peers-error { margin: 0; font-size: 13px; color: ${ERROR_TEXT}; overflow-wrap: anywhere; }
.dsh-session-peers-problem { max-height: 100px; overflow-y: auto; }
:where(:is(.dsh-session-peers-app, .dsh-session-peers-dialog, .dsh-session-peers-ext, .dsh-session-peers-key-form) :is(button, input, [tabindex='0']):focus-visible) { outline: ${FOCUS}; outline-offset: 2px; }
.dsh-session-peers-tag { padding: 0 7px; border-radius: 6px; font-size: 11.5px; line-height: 18px; font-weight: 500; white-space: nowrap; background: var(--dsw-alias-interactive-bg-hover); color: ${MUTED_TEXT}; }
.dsh-session-peers-tag[data-tone='open'] { background: var(--dsw-alias-state-business-tertiary); color: ${LINK_TEXT}; }
.dsh-session-peers-tag[data-tone='warn'] { background: var(--dsw-alias-state-warn-tertiary); color: ${WARN_TEXT}; }
.dsh-session-peers-count { flex: none; box-sizing: border-box; min-width: 20px; padding: 0 6px; border-radius: 10px; corner-shape: round; text-align: center; font-size: 11.5px; line-height: 18px; font-variant-numeric: tabular-nums; background: var(--dsw-alias-interactive-bg-active); color: ${MUTED_TEXT}; }
.dsh-session-peers-count[data-tone='due'] { background: var(--dsw-alias-state-warn-primary); color: light-dark(var(--dsw-alias-label-primary), var(--dsw-alias-label-primary-foreground)); font-weight: 600; }
.dsh-session-peers-count[data-tone='new'] { background: ${LINK_TEXT}; color: var(--dsw-alias-label-primary-foreground); font-weight: 600; }
.dsh-session-peers-counter { display: inline-flex; gap: 4px; }
.dsh-session-peers-counter[data-rail='true'] { transform: translate(4px, -4px); }
.dsh-session-peers-counter[data-rail='true'] .dsh-session-peers-count { min-width: 14px; padding: 0 3px; font-size: 10px; line-height: 14px; }
.dsh-session-peers-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.dsh-session-peers-avatar { position: relative; display: inline-grid; place-items: center; flex: none; width: var(--dsh-session-peers-size); height: var(--dsh-session-peers-size); border-radius: 30%; background: oklch(0.54 0.13 var(--dsh-session-peers-hue)); color: var(--dsw-alias-label-on-color); font-size: calc(var(--dsh-session-peers-size) * 0.38); line-height: 1; font-weight: 600; letter-spacing: 0.02em; user-select: none; }
.dsh-session-peers-avatar-human { border-radius: 50%; corner-shape: round; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
.dsh-session-peers-avatar[data-activity]::after { content: ''; position: absolute; right: -3px; bottom: -3px; box-sizing: border-box; width: 11px; height: 11px; border: 2px solid var(--dsw-alias-bg-base); border-radius: 50%; corner-shape: round; }
.dsh-session-peers-avatar[data-activity='running']::after { background: var(--dsw-alias-state-success-primary); }
.dsh-session-peers-avatar[data-activity='waiting_for_human']::after { background: var(--dsw-alias-state-warn-primary); }
.dsh-session-peers-avatar[data-activity='idle']::after { background: var(--dsw-alias-label-tertiary); }
.dsh-session-peers-avatar[data-activity='stopped_by_human']::after { background: var(--dsw-alias-state-error-primary); }
.dsh-session-peers-avatar[data-activity='not_loaded']::after { border-color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-base); width: 9px; height: 9px; right: -2px; bottom: -2px; }
.dsh-session-peers-avatars { display: inline-flex; align-items: center; gap: 3px; }
.dsh-session-peers-avatars small { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
`

/** A Session as a chip and as a word. The state of a delivery belongs to one Session, so it is a part of its chip. */
const NAMES = `
.dsh-session-peers-lead { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
.dsh-session-peers-lead > span:first-child { flex: none; }
.dsh-session-peers-lead > span:first-child, .dsh-session-peers-lead > span > [role='img'] { display: inline-flex; }
.dsh-session-peers-stop { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) .dsh-session-peers-session { box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; height: 24px; padding: 0 8px 0 3px; border: 0; border-radius: 7px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; line-height: 20px; font-weight: 500; text-align: start; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) button.dsh-session-peers-session { cursor: pointer; }
.dsh-session-peers-session > span:last-child { min-width: 0; max-width: 305px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) .dsh-session-peers-session[data-kind] { padding-right: 0; background: none; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) .dsh-session-peers-session[data-kind='gone'] { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-session[data-kind='gone'] .dsh-session-peers-avatar { filter: grayscale(1); opacity: 0.8; }
.dsh-session-peers-stop > .dsh-session-peers-tag { flex: none; }
.dsh-session-peers-session[data-kind] ~ .dsh-session-peers-tag { margin-inline-start: 6px; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) button.dsh-session-peers-session:not(:last-child) { border-start-end-radius: 0; border-end-end-radius: 0; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) button.dsh-session-peers-session + .dsh-session-peers-tag { border-radius: 0 7px 7px 0; line-height: 24px; }
.dsh-session-peers-app .dsh-session-peers-others { height: 24px; padding: 0 6px; border: 0; border-radius: 7px; background: none; color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; }
:is(.dsh-session-peers-app, .dsh-session-peers-ext) .dsh-session-peers-name { display: inline; min-width: 0; padding: 0; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; text-align: start; overflow-wrap: anywhere; cursor: pointer; }
`

const CONFIGURATION = `
.dsh-session-peers-page { display: flex; flex-direction: column; gap: 18px; }
.dsh-session-peers-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 24px; }
.dsh-session-peers-row > div:first-child { flex: 1 1 0; min-width: min(180px, 100%); }
.dsh-session-peers-label { margin: 0; font-size: 13px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-hint { margin: 0; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-number { display: flex; flex: none; align-items: center; gap: 8px; width: 200px; max-width: 100%; }
.dsh-session-peers-number > span { flex: 1; min-width: 0; }
.dsh-session-peers-select { flex: none; max-width: 100%; height: 32px; padding: 0 8px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; }
.dsh-session-peers-select:focus-visible { outline: ${FOCUS}; }
`

const FRAME = `
.dsh-session-peers-app { container: dsh-session-peers-app / inline-size; box-sizing: border-box; display: flex; flex-direction: column; flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 0; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.dsh-session-peers-app *, .dsh-session-peers-app *::before, .dsh-session-peers-app *::after { box-sizing: border-box; }
:where(.dsh-session-peers-app button) { font: inherit; }
:where(.dsh-session-peers-app :is(h1, h2, p)) { margin: 0; }
.dsh-session-peers-app .dsh-session-peers-btn { height: 32px; padding: 0 12px; gap: 6px; border-radius: 9px; font-size: 13px; line-height: 20px; font-weight: 500; white-space: nowrap; flex: none; }
.dsh-session-peers-app .dsh-session-peers-strip .dsh-session-peers-btn, .dsh-session-peers-app .dsh-session-peers-resolve, .dsh-session-peers-app .dsh-session-peers-back { height: 28px; padding: 0 10px; font-size: 12px; }
.dsh-session-peers-app .dsh-session-peers-error { font-size: 12px; line-height: 18px; }

.dsh-session-peers-top { flex: none; display: flex; align-items: center; gap: 12px; padding: 12px 20px; padding-top: max(12px, var(--dsh-frame-top-clearance, 0px)); padding-left: max(20px, var(--dsh-frame-leading-clearance, 0px)); border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-top h1 { font-size: 15px; font-weight: 600; white-space: nowrap; }
.dsh-session-peers-summary { color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-session-peers-stale { color: ${WARN_TEXT}; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-session-peers-search { display: flex; align-items: center; gap: 8px; width: 230px; height: 32px; margin-left: auto; padding: 0 10px; border-radius: 9px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-search svg { flex: none; }
.dsh-session-peers-app .dsh-session-peers-search input { flex: 1; min-width: 0; padding: 0; border: 0; outline: 0; background: none; color: var(--dsw-alias-label-primary); font: inherit; }
.dsh-session-peers-search:focus-within { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
.dsh-session-peers-search input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }
.dsh-session-peers-switch { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.dsh-session-peers-app .dsh-session-peers-switch button[aria-checked='true'] { background: var(--dsw-alias-state-success-primary); }
.dsh-session-peers-app .dsh-session-peers-switch button[aria-checked='true'] > span { background: var(--dsw-alias-switch-thumb); }
.dsh-session-peers-switch .dsh-session-peers-error { white-space: normal; }

.dsh-session-peers-columns { flex: 1; min-height: 0; display: grid; grid-template-columns: 248px minmax(0, 1fr); }
.dsh-session-peers-columns[data-view='threads'] { grid-template-columns: 248px 340px minmax(0, 1fr); }
.dsh-session-peers-columns > * { min-height: 0; overflow-y: auto; }
.dsh-session-peers-nav { padding: 12px 10px; border-right: 0.5px solid var(--dsw-alias-border-l2); background: color-mix(in srgb, var(--dsw-alias-label-primary) 2%, var(--dsw-alias-bg-base)); }
.dsh-session-peers-app :is(.dsh-session-peers-nav button, .dsh-session-peers-agent) { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 10px; border: 0; border-radius: 9px; background: none; color: var(--dsw-alias-label-secondary); text-align: start; cursor: pointer; }
.dsh-session-peers-app :is(.dsh-session-peers-nav button, .dsh-session-peers-agent)[aria-current='true'] { background: var(--dsw-alias-interactive-bg-active); color: var(--dsw-alias-label-primary); font-weight: 500; }
.dsh-session-peers-nav h2 { padding: 18px 10px 6px; font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-nav svg { flex: none; }
.dsh-session-peers-nav .dsh-session-peers-count { margin-left: auto; }
.dsh-session-peers-agent > span:last-child { flex: 1; min-width: 0; }
.dsh-session-peers-agent :is(b, small) { display: block; overflow: hidden; text-overflow: ellipsis; }
.dsh-session-peers-agent b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-agent small { white-space: nowrap; font-size: 11.5px; line-height: 16px; font-weight: 400; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-nav-short { display: none; }
.dsh-session-peers-app .dsh-session-peers-nav .dsh-session-peers-nav-agents { display: none; }

.dsh-session-peers-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 40px 24px; text-align: center; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-empty p { max-width: 320px; text-wrap: balance; }
.dsh-session-peers-conversation > .dsh-session-peers-empty { flex: 1; }
.dsh-session-peers-failure { margin: 4px 0; }
.dsh-session-peers-skeleton > div { padding: 12px; }
.dsh-session-peers-skeleton i { display: block; height: 10px; margin-bottom: 9px; border-radius: 5px; background: var(--dsw-alias-bg-skeleton); animation: dsh-session-peers-pulse 1.4s ease-in-out infinite alternate; }
.dsh-session-peers-skeleton i:nth-child(1) { width: 70%; }
.dsh-session-peers-skeleton i:nth-child(3) { width: 40%; }
@keyframes dsh-session-peers-pulse { to { opacity: 0.45; } }
`

const THREADS = `
.dsh-session-peers-list { padding: 12px; border-right: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.dsh-session-peers-bar > b { font-size: 14px; font-weight: 600; }
.dsh-session-peers-app .dsh-session-peers-segments { padding: 4px; border-radius: 10px; }
.dsh-session-peers-app .dsh-session-peers-segments [role='tab'] { height: 24px; padding: 0 9px; font-size: 12px; line-height: 18px; }
.dsh-session-peers-app .dsh-session-peers-card { display: block; width: 100%; margin-bottom: 2px; padding: 11px 12px; border: 0; border-radius: 12px; background: none; color: inherit; text-align: start; cursor: pointer; }
.dsh-session-peers-app .dsh-session-peers-card[aria-current='true'] { background: var(--dsw-alias-interactive-bg-active); }
.dsh-session-peers-app :is(.dsh-session-peers-card, .dsh-session-peers-nav button, .dsh-session-peers-agent):focus-visible { outline-offset: -2px; }
.dsh-session-peers-card-head { display: flex; align-items: baseline; gap: 8px; }
.dsh-session-peers-card-head strong { flex: 1; min-width: 0; font-weight: 500; line-height: 19px; overflow-wrap: anywhere; text-wrap: pretty; }
.dsh-session-peers-card-unread strong { font-weight: 650; }
.dsh-session-peers-card time, .dsh-session-peers-card-foot { font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.dsh-session-peers-card-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; margin: 3px 0 8px; overflow: hidden; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-card-foot { display: flex; align-items: center; gap: 8px; }
.dsh-session-peers-card-end { display: flex; align-items: center; gap: 6px; margin-left: auto; }
.dsh-session-peers-unread { width: 8px; height: 8px; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-link); }
.dsh-session-peers-chip { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; padding: 1px 8px; border-radius: 7px; background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); font-family: ${MONO}; font-size: 11.5px; line-height: 18px; overflow-wrap: anywhere; }
.dsh-session-peers-chip button { display: inline-flex; padding: 2px; border: 0; border-radius: 4px; background: none; color: inherit; cursor: pointer; }

.dsh-session-peers-conversation { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
.dsh-session-peers-columns > .dsh-session-peers-conversation { overflow: hidden; }
.dsh-session-peers-conversation-head { flex: none; padding: 16px 24px 12px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-conversation-head h2 { font-size: 17px; line-height: 24px; font-weight: 600; overflow-wrap: anywhere; text-wrap: balance; }
.dsh-session-peers-app .dsh-session-peers-back { display: none; margin-bottom: 8px; }
.dsh-session-peers-heading { display: flex; align-items: flex-start; gap: 12px; }
.dsh-session-peers-heading h2 { flex: 1; min-width: 0; }
.dsh-session-peers-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
.dsh-session-peers-app .dsh-session-peers-resolve { margin: -2px 0; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-posts { position: relative; flex: 1; min-height: 0; padding: 18px 24px; overflow-y: auto; }
.dsh-session-peers-app .dsh-session-peers-posts:focus-visible { outline-offset: -2px; }
.dsh-session-peers-new-hint { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-older { display: flex; margin: 0 auto 18px; }
.dsh-session-peers-jump { flex: none; display: flex; justify-content: center; padding: 3px 24px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-jump[data-side='below'] { padding-bottom: 8px; border-top: 0.5px solid var(--dsw-alias-border-l2); border-bottom: 0; }
.dsh-session-peers-app .dsh-session-peers-jump .dsh-session-peers-btn { height: 24px; padding: 0 10px; font-size: 12px; line-height: 18px; color: ${LINK_TEXT}; }
.dsh-session-peers-post { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 12px; max-width: 760px; margin-bottom: 20px; }
.dsh-session-peers-post header { display: flex; align-items: baseline; gap: 8px; }
.dsh-session-peers-post header b { min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.dsh-session-peers-post time { font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.dsh-session-peers-post .dsh-session-peers-text { margin: 2px 0 6px; }
.dsh-session-peers-copy { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-reach { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 11.5px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-reach > span { display: inline-flex; align-items: flex-start; gap: 5px; min-width: 0; overflow-wrap: anywhere; }
.dsh-session-peers-reach svg { flex: none; margin-top: 2.5px; }
.dsh-session-peers-reach [data-tone='warn'] { color: ${WARN_TEXT}; }
.dsh-session-peers-reach [data-tone='error'] { color: ${ERROR_TEXT}; }
.dsh-session-peers-reach .dsh-session-peers-name { text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 40%, transparent); text-underline-offset: 3px; }
.dsh-session-peers-app .dsh-session-peers-reach-toggle { display: inline-flex; align-items: flex-start; gap: 5px; padding: 0; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
.dsh-session-peers-reach-toggle[aria-expanded='true'] svg:last-child { transform: rotate(180deg); }
.dsh-session-peers-reach-names { flex: 1 1 100%; min-width: 0; display: flex; flex-wrap: wrap; gap: 4px 6px; padding: 2px 0 4px; }
.dsh-session-peers-app .dsh-session-peers-reach-note { flex-basis: 100%; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-event { display: flex; align-items: center; gap: 8px; max-width: 760px; margin-bottom: 20px; font-size: 12px; color: var(--dsw-alias-label-secondary); text-align: center; text-wrap: balance; overflow-wrap: anywhere; }
.dsh-session-peers-event::before, .dsh-session-peers-event::after { content: ''; flex: 1; min-width: 12px; height: 0.5px; background: var(--dsw-alias-border-l2); }

.dsh-session-peers-composer { flex: none; max-width: 760px; margin: 0 24px 20px; border: 0; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-elevation-soft); }
.dsh-session-peers-composer:has(textarea:focus-visible, .dsh-session-peers-composer-title:focus-visible) { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
.dsh-session-peers-app .dsh-session-peers-composer :is(textarea, .dsh-session-peers-composer-title) { display: block; width: 100%; padding: 12px 14px 4px; border: 0; outline: 0; background: none; color: inherit; font: inherit; }
.dsh-session-peers-app .dsh-session-peers-composer .dsh-session-peers-composer-title { padding-bottom: 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); border-radius: 0; font-weight: 600; }
.dsh-session-peers-composer textarea { min-height: 58px; max-height: 200px; resize: none; field-sizing: content; }
.dsh-session-peers-composer ::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }
.dsh-session-peers-composer[aria-busy='true'] textarea { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-composer-files { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 14px; }
.dsh-session-peers-composer-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px 8px 14px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-composer-send { margin-left: auto; }
.dsh-session-peers-app :is(.dsh-session-peers-to, .dsh-session-peers-add) { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; min-height: 28px; padding: 2px 8px 2px 3px; border: 1px solid var(--dsw-alias-border-l3); border-radius: 8px; background: none; color: var(--dsw-alias-label-primary); text-align: start; cursor: pointer; }
.dsh-session-peers-app .dsh-session-peers-to[aria-pressed='false'] { border-style: dashed; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-to[aria-pressed='false'] .dsh-session-peers-avatar { opacity: 0.35; }
.dsh-session-peers-to-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-session-peers-to small { font-size: 11.5px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-add { padding: 2px 8px; border-style: dashed; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app :is(.dsh-session-peers-to, .dsh-session-peers-add):disabled { cursor: default; }
.dsh-session-peers-option { display: flex; flex-direction: column; min-width: 0; line-height: 18px; }
.dsh-session-peers-option small { font-size: 11.5px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-composer-hint { padding: 0 14px 10px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-composer-hint.dsh-session-peers-error { color: ${ERROR_TEXT}; }
.dsh-session-peers-composer-hint b { font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-app .dsh-session-peers-composer-effects { display: none; }
`

const VIEWS = `
.dsh-session-peers-pane { padding: 22px 28px; }
.dsh-session-peers-pane > * { max-width: 860px; }
.dsh-session-peers-pane > h2, .dsh-session-peers-hero h2 { font-size: 18px; line-height: 26px; font-weight: 600; overflow-wrap: anywhere; }
.dsh-session-peers-app .dsh-session-peers-intro { margin: 2px 0 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-note { margin-top: 14px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-decision { padding: 16px 18px 0; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: 14px; background: var(--dsw-alias-bg-layer-1); }
.dsh-session-peers-decision + .dsh-session-peers-decision { margin-top: 12px; }
.dsh-session-peers-actions { position: sticky; bottom: 0; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; padding: 10px 0 16px; background: var(--dsw-alias-bg-layer-1); }
.dsh-session-peers-hero { display: flex; align-items: flex-start; gap: 16px; }
.dsh-session-peers-hero > div { flex: 1; min-width: 0; }
.dsh-session-peers-hero p { margin-top: 2px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-hero .dsh-session-peers-avatar::after { right: -2px; bottom: -2px; width: 14px; height: 14px; }
.dsh-session-peers-profile { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 20px; margin: 18px 0 22px; }
.dsh-session-peers-profile dt, .dsh-session-peers-profile i { color: var(--dsw-alias-label-secondary); font-style: normal; }
.dsh-session-peers-profile dd { margin: 0; overflow-wrap: anywhere; }
.dsh-session-peers-flow { display: grid; grid-template-columns: 22px minmax(0, 1fr) max-content; gap: 3px 10px; padding: 12px 0; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-flow > span:first-child { padding-top: 4px; }
.dsh-session-peers-flow[data-direction='sent'] > span:first-child { color: var(--dsw-alias-link); }
.dsh-session-peers-flow[data-direction='received'] > span:first-child { color: var(--dsw-alias-state-done-primary); }
.dsh-session-peers-route { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; min-height: 24px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-everyone { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px 0 7px; border-radius: 7px; background: var(--dsw-alias-state-business-tertiary); color: ${MARK_TEXT}; font-weight: 500; white-space: nowrap; }
.dsh-session-peers-also { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; }
.dsh-session-peers-flow .dsh-session-peers-done:first-child::first-letter { text-transform: uppercase; }
.dsh-session-peers-flow-body { grid-column: 2 / -1; min-width: 0; }
.dsh-session-peers-app .dsh-session-peers-place { display: flex; align-items: flex-start; gap: 6px; max-width: 100%; margin: 0; padding: 0; border: 0; border-radius: 4px; background: none; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; text-align: start; overflow-wrap: anywhere; }
.dsh-session-peers-app button.dsh-session-peers-place { cursor: pointer; }
.dsh-session-peers-place svg { flex: none; margin-top: 2px; }
.dsh-session-peers-flow-body > p { margin-top: 2px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-session-peers-flow-body > .dsh-session-peers-preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-flow-body > .dsh-session-peers-text { margin-top: 2px; }
.dsh-session-peers-app .dsh-session-peers-more { display: block; margin-top: 2px; padding: 0; border: 0; border-radius: 4px; background: none; color: ${LINK_TEXT}; font-size: 12px; font-weight: 500; text-align: start; cursor: pointer; }
.dsh-session-peers-flow-end { align-self: start; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: 24px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.dsh-session-peers-pane[data-log] { padding-top: 0; overflow-anchor: none; }
.dsh-session-peers-app .dsh-session-peers-log-head { align-items: flex-start; margin-bottom: 6px; padding-top: 22px; }
.dsh-session-peers-app .dsh-session-peers-pane:not([data-log]) > .dsh-session-peers-log-head { padding-top: 0; }
/* It gets the focus by code, when the button that had it is gone. */
.dsh-session-peers-app .dsh-session-peers-log-head h2:focus { outline: none; }
.dsh-session-peers-log-head h2 { font-size: 18px; line-height: 26px; font-weight: 600; }
.dsh-session-peers-log-head p { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-day { position: sticky; top: 0; z-index: 1; margin: 0; padding: 10px 0 6px; background: var(--dsw-alias-bg-base); font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-log { display: grid; grid-template-columns: 28px minmax(0, 1fr) max-content; gap: 3px 10px; padding: 12px 0; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-log > .dsh-session-peers-avatar { grid-row: 1 / span 2; margin-top: 1px; }
.dsh-session-peers-log .dsh-session-peers-route > b { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-log .dsh-session-peers-route > b:has(> button) { display: flex; overflow: visible; }
.dsh-session-peers-app .dsh-session-peers-log .dsh-session-peers-route > b > .dsh-session-peers-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-session-peers-log:has(> .dsh-session-peers-route > .dsh-session-peers-tag) > .dsh-session-peers-avatar { filter: grayscale(1); opacity: 0.8; }
.dsh-session-peers-log .dsh-session-peers-route > b:has(+ .dsh-session-peers-tag) { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-log .dsh-session-peers-reach-toggle { align-items: center; font-size: 12px; line-height: 18px; }
.dsh-session-peers-app .dsh-session-peers-log-older { display: flex; margin: 14px auto 6px; }
.dsh-session-peers-files { width: 100%; border-collapse: collapse; }
.dsh-session-peers-files th { padding: 6px 12px 6px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); font-weight: 500; text-align: start; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-files td { padding: 11px 12px 11px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); vertical-align: middle; }
.dsh-session-peers-files td:first-child { font-family: ${MONO}; font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dsh-session-peers-files td:nth-child(3) { white-space: nowrap; }
.dsh-session-peers-files :is(th, td):last-child { padding-right: 0; text-align: end; }
.dsh-session-peers-app .dsh-session-peers-people .dsh-session-peers-agent { padding: 10px 4px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); border-radius: 0; }

.dsh-session-peers-strip { flex: none; display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-strip b, .dsh-session-peers-banner > b { font-weight: 600; }
.dsh-session-peers-strip > .dsh-session-peers-btn:last-child { margin-left: auto; }
.dsh-session-peers-tab > .dsh-session-peers-list { flex: 1; min-height: 0; border: 0; overflow-y: auto; }
.dsh-session-peers-banner { margin-bottom: 12px; padding: 10px 12px; border-radius: 12px; background: var(--dsw-alias-state-warn-tertiary); }
.dsh-session-peers-banner .dsh-session-peers-actions { padding-bottom: 8px; background: var(--dsw-alias-state-warn-tertiary); }
.dsh-session-peers-banner .dsh-session-peers-decision { padding: 6px 0 0; border: 0; background: none; }
.dsh-session-peers-banner .dsh-session-peers-decision + .dsh-session-peers-decision { margin-top: 10px; padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l3); border-radius: 0; }
.dsh-session-peers-banner .dsh-session-peers-messages { max-height: 160px; }
.dsh-session-peers-direct { margin-top: 16px; padding: 0 12px; }
.dsh-session-peers-direct h2 { padding-bottom: 8px; font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
`

/** Messages from outside DSH: one colour, one icon and one badge everywhere, the card in the chat, and the popup. */
const EXTERNAL = `
.dsh-session-peers-tag[data-tone='external'] { background: ${OUTSIDE_TINT}; color: ${OUTSIDE_TEXT}; }
.dsh-session-peers-outside { display: inline-grid; place-items: center; flex: none; width: var(--dsh-session-peers-size); height: var(--dsh-session-peers-size); border-radius: 30%; background: ${OUTSIDE_TINT}; color: ${OUTSIDE_TEXT}; }
.dsh-session-peers-log > .dsh-session-peers-outside { grid-row: 1 / span 2; margin-top: 1px; }
.dsh-session-peers-messages[data-external] { padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-markdown-code-block); }
.dsh-session-peers-who-unit { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }

.dsh-session-peers-ext { container: dsh-session-peers-ext / inline-size; min-width: 0; margin-block: 10px; border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-elevation-soft); overflow: clip; scroll-margin: 16px; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-incoming { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 30%; background: var(--dsw-alias-state-business-tertiary); color: ${MARK_TEXT}; }
/* The card of a message from another Session has the same frame in the accent of the app, once per letter. */
.dsh-session-peers-ext { --dsh-session-peers-ext-accent: var(--dsw-alias-state-done-primary); }
.dsh-session-peers-ext[data-from='session'] { --dsh-session-peers-ext-accent: var(--dsw-alias-state-business-primary); }
.dsh-session-peers-ext > section + section { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-ext > header, .dsh-session-peers-ext > section > header { display: grid; grid-template-columns: 32px minmax(0, 1fr) max-content; align-items: center; gap: 0 12px; padding: 12px 16px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); background: color-mix(in srgb, var(--dsh-session-peers-ext-accent) 5%, var(--dsw-alias-bg-layer-1)); }
.dsh-session-peers-ext-line { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; min-width: 0; }
.dsh-session-peers-ext-line b { min-width: 0; font-size: 14px; line-height: 22px; font-weight: 600; overflow-wrap: anywhere; }
.dsh-session-peers-ext-source { display: flex; align-items: flex-start; gap: 5px; margin: 1px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-ext-source svg { flex: none; margin-top: 2.5px; }
.dsh-session-peers-ext-source b { font-weight: 400; }
.dsh-session-peers-ext-source > span { min-width: 0; overflow-wrap: anywhere; }
.dsh-session-peers-ext .dsh-session-peers-ext-source .dsh-session-peers-name { color: ${LINK_TEXT}; font-weight: 500; }
.dsh-session-peers-ext-line .dsh-session-peers-lead { gap: 6px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-ext[data-via='internet'] .dsh-session-peers-ext-source :is(b, svg) { font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-ext > header time, .dsh-session-peers-ext > section > header time { align-self: start; font-size: 12px; line-height: 22px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.dsh-session-peers-ext-text { padding: 12px 16px 14px; }
/* Ten lines. The height is there because a clamp does not count the lines of a code block. */
.dsh-session-peers-ext-text[data-cut='true'] > div { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 10; max-height: 210px; overflow: hidden; }
.dsh-session-peers-ext-text[data-cut='true'][data-long='true'] > div { mask-image: linear-gradient(#000 calc(100% - 28px), rgb(0 0 0 / 25%)); }
.dsh-session-peers-ext-text:not(:last-child) { padding-bottom: 4px; }
.dsh-session-peers-ext-more { padding: 2px 10px 10px; }
.dsh-session-peers-ext-more button { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px; border: 0; border-radius: var(--dsw-radius-sm); background: none; color: ${LINK_TEXT}; font: inherit; font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer; }
.dsh-session-peers-ext-more button:focus-visible { outline: ${FOCUS}; }
.dsh-session-peers-ext-more button[aria-expanded='true'] svg { transform: rotate(180deg); }
.dsh-session-peers-ext:focus { outline: none; }
.dsh-session-peers-ext[data-flash] { animation: dsh-session-peers-flash 1.8s ease-out; }
@keyframes dsh-session-peers-flash { 0%, 45% { box-shadow: 0 0 0 2px var(--dsw-alias-state-done-primary); } 100% { box-shadow: 0 0 0 2px transparent; } }
@container dsh-session-peers-ext (max-width: 460px) {
  .dsh-session-peers-ext > header, .dsh-session-peers-ext > section > header { gap: 0 10px; padding: 12px; }
  /* The time stands next to the tag, so that the sender and the thread have the whole width. */
  .dsh-session-peers-ext > section > header { position: relative; grid-template-columns: 32px minmax(0, 1fr); align-items: start; }
  .dsh-session-peers-ext > section > header time { position: absolute; inset: 12px 12px auto auto; line-height: 18px; }
  .dsh-session-peers-ext-line .dsh-session-peers-lead { flex-basis: 100%; align-items: flex-start; line-height: 24px; }
  .dsh-session-peers-ext-line .dsh-session-peers-stop { flex-wrap: wrap; row-gap: 2px; }
  .dsh-session-peers-ext > section .dsh-session-peers-ext-line { row-gap: 4px; }
  .dsh-session-peers-ext-text { padding-inline: 12px; }
  .dsh-session-peers-ext-more { padding-inline: 6px; }
}
`

const KEYS = `
.dsh-session-peers-keys { margin-top: 16px; padding: 14px 12px 4px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-keys > header { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; }
.dsh-session-peers-keys h2 { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-app .dsh-session-peers-key-btn { height: 28px; padding: 0 10px; font-size: 12px; }
.dsh-session-peers-key { display: grid; grid-template-columns: 28px minmax(0, 1fr) max-content; gap: 4px 10px; padding: 12px 0; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-session-peers-keys > .dsh-session-peers-key:first-of-type { border-top: 0; }
.dsh-session-peers-key > .dsh-session-peers-outside { grid-area: 1 / 1 / span 2; margin-top: 1px; }
.dsh-session-peers-key > .dsh-session-peers-key-btn { grid-area: 1 / 3; }
.dsh-session-peers-key:is([data-state='expired'], [data-state='revoked']) > .dsh-session-peers-outside { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-key-line { grid-area: 1 / 2; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; min-width: 0; min-height: 28px; }
.dsh-session-peers-key-line b { min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.dsh-session-peers-key-line .dsh-session-peers-lead > span:first-child { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-key-facts { grid-area: 2 / 2 / auto / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-key-maker { display: inline-flex; align-items: center; gap: 12px; white-space: nowrap; }
.dsh-session-peers-key-maker > span { display: inline-flex; align-items: center; gap: 5px; }
.dsh-session-peers-app .dsh-session-peers-used { position: relative; display: inline-flex; align-items: center; gap: 4px; padding: 0 7px; border: 0; border-radius: 6px; background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 15%, transparent); color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 42%, var(--dsw-alias-label-primary)); font-size: 11.5px; line-height: 18px; font-weight: 500; cursor: pointer; }
.dsh-session-peers-ask { grid-column: 2 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin-top: 6px; padding: 8px 8px 8px 12px; border-radius: 10px; background: var(--dsw-alias-state-warn-tertiary); font-size: 12px; line-height: 18px; }
.dsh-session-peers-ask p { flex: 1 1 180px; }
.dsh-session-peers-ask > span { display: inline-flex; gap: 6px; }
.dsh-session-peers-keys > .dsh-session-peers-empty { padding: 16px 12px 20px; }

.dsh-session-peers-key-dialog.dsh-session-peers-key-dialog { width: min(560px, 100%); max-height: 100%; }
.dsh-session-peers-key-content { min-height: 0; overflow-y: auto; }
.dsh-session-peers-key-form { display: flex; flex-direction: column; gap: 18px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-key-form[data-made] { gap: 12px; }
.dsh-session-peers-key-form p { margin: 0; }
.dsh-session-peers-field { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; margin: 0; padding: 0; border: 0; }
.dsh-session-peers-field > :is(label, legend, .dsh-session-peers-field-label) { padding: 0; font-weight: 500; }
.dsh-session-peers-field > legend { margin-bottom: 6px; }
.dsh-session-peers-key-form input[type='text'] { box-sizing: border-box; width: 100%; height: 36px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; }
.dsh-session-peers-key-form input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }
.dsh-session-peers-key-form input[type='text']:focus-visible { outline: ${FOCUS}; }
.dsh-session-peers-key-form input[type='text'][aria-invalid='true'] { border: 1.5px solid var(--dsw-alias-state-error-primary); }
.dsh-session-peers-choices { display: grid; gap: 8px; width: 100%; }
.dsh-session-peers-choices[data-pair] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.dsh-session-peers-hours { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-session-peers-key-form .dsh-session-peers-hours > input[type='text'] { width: 88px; font-variant-numeric: tabular-nums; }
.dsh-session-peers-hours > span { display: inline-flex; flex-wrap: wrap; gap: 6px; margin-inline-start: 6px; }
.dsh-session-peers-hours button { height: 28px; padding: 0 10px; border: 0; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; cursor: pointer; }
.dsh-session-peers-hours button[aria-pressed='true'] { background: var(--dsw-alias-state-business-tertiary); color: ${LINK_TEXT}; font-weight: 500; }
.dsh-session-peers-key-form > .dsh-session-peers-standing { color: ${WARN_TEXT}; }
.dsh-session-peers-choice { position: relative; display: grid; grid-template: auto 1fr / 16px minmax(0, 1fr) 16px; align-content: start; gap: 2px 8px; padding: 11px 12px; border-radius: var(--dsw-radius-md); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l4); cursor: pointer; }
.dsh-session-peers-choice > svg { margin-top: 2px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-choice b { min-width: 0; font-weight: 500; overflow-wrap: anywhere; }
.dsh-session-peers-choice small { grid-column: 2 / -1; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-choice input { width: 16px; height: 16px; margin: 2px 0 0; accent-color: color-mix(in srgb, var(--dsw-alias-link) 88%, black); }
.dsh-session-peers-choice:has(:checked) { background: color-mix(in srgb, var(--dsw-alias-link) 7%, transparent); box-shadow: inset 0 0 0 1.5px var(--dsw-alias-state-business-primary); }
.dsh-session-peers-choice:has(:focus-visible) { outline: ${FOCUS}; outline-offset: 2px; }
.dsh-session-peers-choice input:focus-visible { outline: none; }
.dsh-session-peers-choice:has(:disabled) { cursor: not-allowed; background: var(--dsw-alias-interactive-bg-hover); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2); }
.dsh-session-peers-choice:has(:disabled) b { color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-prompt { padding: 14px 0; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-markdown-code-block); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2); }
/* Always whole lines. The fade says that more follows, and goes away at the end. */
.dsh-session-peers-prompt > pre { --dsh-session-peers-prompt-height: 40vh; margin: 0; max-height: 266px; max-height: round(down, min(266px, var(--dsh-session-peers-prompt-height) - 28px), 19px); padding: 0 16px; overflow: auto; overscroll-behavior: contain; color: var(--dsw-alias-label-primary); font: 11px/19px ${MONO}; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-session-peers-prompt[data-end='false'] > pre { mask-image: linear-gradient(#000 calc(100% - 57px), rgb(0 0 0 / 15%)); }
.dsh-session-peers-prompt > pre:focus-visible { outline: none; }
.dsh-session-peers-prompt:has(> pre:focus-visible) { outline: ${FOCUS}; }
.dsh-session-peers-prompt ::selection { background: color-mix(in srgb, var(--dsw-alias-link) 35%, transparent); }
.dsh-session-peers-wait { display: flex; align-items: center; gap: 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-session-peers-wait i { flex: none; width: 8px; height: 8px; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-state-business-primary); animation: dsh-session-peers-pulse 1.4s ease-in-out infinite alternate; }
.dsh-session-peers-key-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
.dsh-session-peers-key-foot[hidden] { display: none; }
.dsh-session-peers-key-foot[data-ask] { justify-content: space-between; padding: 10px 10px 10px 14px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-state-warn-tertiary); font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-session-peers-key-foot[data-ask] p { flex: 1 1 220px; margin: 0; }
.dsh-session-peers-key-foot[data-ask] > span { display: inline-flex; flex-wrap: wrap; gap: 8px; }
.dsh-session-peers-key-foot .dsh-session-peers-copy-main { min-width: 142px; }
.dsh-session-peers-key-foot > .dsh-session-peers-error { flex: 1 1 100%; }
`

const RESPONSIVE = `
@media (hover: hover) {
  .dsh-session-peers-app :is(.dsh-session-peers-nav button, .dsh-session-peers-agent, .dsh-session-peers-card):not([aria-current='true']):hover, .dsh-session-peers-app :is(.dsh-session-peers-to, .dsh-session-peers-add, .dsh-session-peers-chip button):not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }
  .dsh-session-peers-app .dsh-session-peers-used:hover { text-decoration: underline; text-underline-offset: 3px; }
  .dsh-session-peers-ext-more button:hover, .dsh-session-peers-choice:not(:has(:disabled, :checked)):hover { background: var(--dsw-alias-interactive-bg-hover); }
  :is(.dsh-session-peers-app, .dsh-session-peers-ext) button.dsh-session-peers-session:hover { background: var(--dsw-alias-interactive-bg-active); }
  :is(.dsh-session-peers-app, .dsh-session-peers-ext) :is(button.dsh-session-peers-session:hover > span:last-child, button.dsh-session-peers-place:hover > span, :is(.dsh-session-peers-name, .dsh-session-peers-others, .dsh-session-peers-more, .dsh-session-peers-reach-toggle):hover) { text-decoration: underline; text-decoration-color: currentColor; text-underline-offset: 3px; }
}
@container dsh-session-peers-app (max-width: 980px) {
  .dsh-session-peers-columns { grid-template-columns: 200px minmax(0, 1fr); }
  .dsh-session-peers-columns[data-view='threads'] { grid-template-columns: 200px minmax(0, 1fr); }
  .dsh-session-peers-columns > .dsh-session-peers-list { border: 0; }
  .dsh-session-peers-columns[data-opened='false'] > .dsh-session-peers-conversation, .dsh-session-peers-columns[data-opened='true'] > .dsh-session-peers-list, .dsh-session-peers-summary { display: none; }
  .dsh-session-peers-app:not(.dsh-session-peers-tab) .dsh-session-peers-back { display: inline-flex; }
}
@container dsh-session-peers-app (max-width: 620px) {
  .dsh-session-peers-columns, .dsh-session-peers-columns[data-view='threads'] { grid-template-columns: minmax(0, 1fr); grid-template-rows: max-content minmax(0, 1fr); }
  .dsh-session-peers-columns[data-opened='true'] { grid-template-rows: minmax(0, 1fr); }
  .dsh-session-peers-columns[data-opened='true'] > .dsh-session-peers-nav, .dsh-session-peers-app .dsh-session-peers-search { display: none; }
  .dsh-session-peers-nav { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 2px; padding: 6px 8px; border: 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); overflow: visible; }
  .dsh-session-peers-app .dsh-session-peers-nav button { position: relative; flex-direction: column; gap: 2px; padding: 6px 2px; font-size: 11.5px; line-height: 16px; text-align: center; }
  .dsh-session-peers-app .dsh-session-peers-nav .dsh-session-peers-nav-agents { display: flex; }
  .dsh-session-peers-app .dsh-session-peers-nav-short { display: inline; }
  .dsh-session-peers-app :is(.dsh-session-peers-nav-long, .dsh-session-peers-nav h2, .dsh-session-peers-nav .dsh-session-peers-agent) { display: none; }
  .dsh-session-peers-nav .dsh-session-peers-count { position: absolute; top: 0; left: calc(50% + 4px); min-width: 16px; margin: 0; padding: 0 4px; font-size: 10.5px; line-height: 15px; }
  .dsh-session-peers-top { padding-right: 16px; }
  .dsh-session-peers-switch { margin-left: auto; }
  .dsh-session-peers-conversation-head { padding: 12px 16px; }
  .dsh-session-peers-conversation-head h2 { font-size: 15px; line-height: 21px; }
  .dsh-session-peers-posts { padding: 14px 16px; }
  .dsh-session-peers-app .dsh-session-peers-event { display: block; }
  .dsh-session-peers-event::before, .dsh-session-peers-event::after { display: none; }
  .dsh-session-peers-composer { margin: 0 12px 12px; }
  .dsh-session-peers-app .dsh-session-peers-to { padding: 2px; }
  .dsh-session-peers-to-name, .dsh-session-peers-to small { display: none; }
  .dsh-session-peers-app .dsh-session-peers-composer-effects { display: flex; flex-wrap: wrap; gap: 0 12px; }
  .dsh-session-peers-pane { padding: 16px; }
  .dsh-session-peers-app .dsh-session-peers-log-head { padding-top: 16px; }
  .dsh-session-peers-hero { flex-wrap: wrap; }
  .dsh-session-peers-flow { grid-template-columns: 18px minmax(0, 1fr) max-content; }
  .dsh-session-peers-files :is(th, td):nth-child(3) { display: none; }
}
/* A dialog is a sheet at the bottom of a small screen. */
@media (max-width: 620px) {
  .dsh-session-peers-dialog-actions { width: 100%; }
  .dsh-session-peers-dialog-actions > button { flex: 1; }
  /* Below the Send button of the chat. */
  .dsh-session-peers-waiting { bottom: calc(6px + env(safe-area-inset-bottom, 0px)); }
  .dsh-session-peers-key-dialog.dsh-session-peers-key-dialog { position: fixed; inset: auto 0 0; width: 100%; max-height: calc(100dvh - 24px); padding-bottom: max(16px, env(safe-area-inset-bottom)); border-radius: 24px 24px 0 0; }
  .dsh-session-peers-key-content.dsh-session-peers-key-content > *, .dsh-session-peers-key-dialog.dsh-session-peers-key-dialog > :last-child { padding-inline: 16px; }
  .dsh-session-peers-key-foot:not([data-ask]) > button { flex: 1 1 0; min-width: max-content; padding-inline: 10px; }
  .dsh-session-peers-prompt > pre { --dsh-session-peers-prompt-height: 34vh; }
  .dsh-session-peers-key-form input[type='text'] { font-size: 16px; }
}
/* Touch areas of 36px. The button "Used" gets its own outside the box, so that the row does not grow. */
@media (max-width: 760px) {
  .dsh-session-peers-app .dsh-session-peers-key-btn { height: 36px; padding: 0 12px; }
  .dsh-session-peers-ext-more button, .dsh-session-peers-hours button, .dsh-session-peers-select { height: 36px; }
  :is(.dsh-session-peers-app, .dsh-session-peers-key-dialog) .dsh-session-peers-key-segments [role='tab'] { height: 36px; }
  .dsh-session-peers-key-line { min-height: 36px; }
  .dsh-session-peers-key { row-gap: 4px; }
  .dsh-session-peers-key-line { row-gap: 4px; }
  .dsh-session-peers-key > .dsh-session-peers-outside { margin-top: 4px; }
  :is(.dsh-session-peers-key, .dsh-session-peers-ext) button.dsh-session-peers-session { position: relative; }
  :is(.dsh-session-peers-key, .dsh-session-peers-ext) button.dsh-session-peers-session::after { content: ''; position: absolute; inset: -6px 0; }
  .dsh-session-peers-used::after { content: ''; position: absolute; inset: -9px 0; }
}
@media (pointer: coarse) {
  .dsh-session-peers-app .dsh-session-peers-composer :is(textarea, .dsh-session-peers-composer-title) { font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-session-peers-ext[data-flash], .dsh-session-peers-wait i { animation: none; }
  .dsh-session-peers-app *, .dsh-session-peers-app *::before, .dsh-session-peers-app *::after { animation: none !important; transition: none !important; }
}
`

/**
 * Install the stylesheet, replacing the one a hot reload left behind.
 * @returns the disposer removing it.
 */
export function installStyles(): () => void {
  document.getElementById(STYLE_ID)?.remove()
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = SHARED + NAMES + CONFIGURATION + FRAME + THREADS + VIEWS + EXTERNAL + KEYS + RESPONSIVE
  document.head.append(element)
  return () => { element.remove() }
}
