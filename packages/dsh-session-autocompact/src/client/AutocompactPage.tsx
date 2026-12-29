/**
 * The Session-autocompact page: four fields and the per-model limit table.
 *
 * The Plugins panel supplies the Host form, so the page owns no second write path: it stages a
 * local draft and saves it in one mutation fenced by the revision it read. Every label comes from
 * the page's locale namespace.
 *
 * @module dsh-session-autocompact/client/AutocompactPage
 */

import { useId, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { MIN_LIMIT_TOKENS } from '../limits.ts'
import {
  LOW_LIMIT_TOKENS, draftFrom, parseDraft, pendingOps, problemOf, routeKey, settingsFrom, wholeNumber,
} from './autocompact-page-controller.ts'
import type { AutocompactDraft, CatalogStore, DraftRow } from './autocompact-page-controller.ts'

/** Locale namespace this page's copy is registered under. */
export const PAGE_LOCALE_NAMESPACE = 'dshSessionAutocompact'

const STYLE_ID = 'dsh-session-autocompact-page'

const PAGE_CSS = `
.dsh-session-autocompact-page { display: flex; flex-direction: column; gap: 18px; }
.dsh-session-autocompact-group { display: flex; flex-direction: column; gap: 10px; }
.dsh-session-autocompact-heading { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; opacity: .62; }
.dsh-session-autocompact-fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
.dsh-session-autocompact-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsh-session-autocompact-label { font-size: 12px; font-weight: 500; }
.dsh-session-autocompact-input { box-sizing: border-box; width: 100%; padding: 6px 8px; border: 1px solid var(--dsw-color-border, #3c3c3c); border-radius: 6px; background: var(--dsw-color-surface-raised, transparent); color: inherit; font: inherit; }
.dsh-session-autocompact-input:disabled { opacity: .55; }
.dsh-session-autocompact-hint { margin: 0; font-size: 11px; opacity: .68; }
.dsh-session-autocompact-message { margin: 0; font-size: 12px; }
.dsh-session-autocompact-message[data-tone="error"] { color: var(--dsw-color-danger, #e5534b); }
.dsh-session-autocompact-tablebox { overflow-x: auto; }
.dsh-session-autocompact-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.dsh-session-autocompact-table th { padding: 4px 8px 4px 0; text-align: left; font-weight: 500; opacity: .62; }
.dsh-session-autocompact-table td { padding: 4px 8px 4px 0; vertical-align: middle; }
.dsh-session-autocompact-table td:nth-child(3) { min-width: 120px; }
.dsh-session-autocompact-actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.dsh-session-autocompact-button { padding: 5px 11px; border: 1px solid var(--dsw-color-border, #3c3c3c); border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.dsh-session-autocompact-button:disabled { opacity: .5; cursor: default; }
.dsh-session-autocompact-button[data-tone="primary"] { border-color: var(--dsw-color-accent, #4c8dff); color: var(--dsw-color-accent, #4c8dff); }
`

/**
 * Install the page stylesheet, replacing the one a hot reload left behind.
 * @returns the disposer removing it.
 */
export function installPageStyles(): () => void {
  document.getElementById(STYLE_ID)?.remove()
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = PAGE_CSS
  document.head.append(element)
  return () => { element.remove() }
}

interface FieldProps {
  readonly label: string
  readonly hint?: string
  /** Validation message; replaces the hint. */
  readonly invalid?: string | undefined
  /** Renders the control with the id its label points at. */
  readonly control: (id: string) => ReactNode
}

function Field({ label, hint, invalid, control }: FieldProps) {
  const id = useId()
  return (
    <div className="dsh-session-autocompact-field">
      <label className="dsh-session-autocompact-label" htmlFor={id}>{label}</label>
      {control(id)}
      {invalid !== undefined
        ? <p className="dsh-session-autocompact-message" data-tone="error" role="status">{invalid}</p>
        : hint === undefined ? null : <p className="dsh-session-autocompact-hint">{hint}</p>}
    </div>
  )
}

/** Props the renderer binds for this page. */
export type AutocompactPageProps =
  PropsRuntime<'plugins.row.config'>
  & PropsLocale<typeof PAGE_LOCALE_NAMESPACE>

/**
 * Bind the page to the plugin's model list.
 * @param catalog - the store owned by the plugin context.
 * @returns the page component.
 */
export function createAutocompactPage(catalog: CatalogStore) {
  return function AutocompactPage({ t, form, view }: AutocompactPageProps) {
    const [draft, setDraft] = useState<AutocompactDraft | undefined>(undefined)
    const [error, setError] = useState<string | undefined>(undefined)
    const [busy, setBusy] = useState(false)
    const [provider, setProvider] = useState('')
    const [model, setModel] = useState('')
    const models = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot)
    const snapshot = form?.state
    const baseline = useMemo(() => settingsFrom(snapshot?.value), [snapshot?.value])

    if (view === 'summary') return <>{t('summary')}</>
    if (form === undefined || snapshot === undefined || snapshot.status === 'unavailable') {
      return <p className="dsh-session-autocompact-message">{t('closed')}</p>
    }
    if (snapshot.status === 'loading') return <p className="dsh-session-autocompact-message">{t('loading')}</p>

    const current = draft ?? draftFrom(baseline)
    const parsed = parseDraft(current)
    const problem = parsed === undefined ? undefined : problemOf(parsed)
    const ops = parsed === undefined ? [] : pendingOps(parsed, baseline)
    const locked = !snapshot.writable || busy
    const edit = (change: Partial<AutocompactDraft>): void => { setDraft({ ...current, ...change }) }
    const editRow = (index: number, limit: string): void => {
      edit({ rows: current.rows.map((row, at) => (at === index ? { ...row, limit } : row)) })
    }

    const save = async (): Promise<void> => {
      setBusy(true)
      setError(undefined)
      try {
        // The revision this render read: a write by someone else in between is refused, not overwritten.
        const accepted = await form.mutate(ops, snapshot.revision)
        setDraft(undefined)
        if (!accepted) setError(t('refused'))
      } catch (failure: unknown) {
        setError(t('failed', { message: failure instanceof Error ? failure.message : String(failure) }))
      } finally {
        setBusy(false)
      }
    }

    const listed = new Set(current.rows.map(row => routeKey(row.provider, row.model)))
    const free = models.groups
      .map(group => ({ ...group, models: group.models.filter(entry => !listed.has(routeKey(group.id, entry.id))) }))
      .filter(group => group.models.length > 0)
    const freeModels = free.find(group => group.id === provider)?.models ?? []
    const addable = freeModels.some(entry => entry.id === model)
    const nameOf = (row: DraftRow): string | undefined =>
      models.groups.find(group => group.id === row.provider)?.models.find(entry => entry.id === row.model)?.name
    const limitError = (text: string): string | undefined =>
      wholeNumber(text, MIN_LIMIT_TOKENS) === undefined ? t('invalidNumber', { min: MIN_LIMIT_TOKENS }) : undefined
    const low = parsed !== undefined
      && [parsed.limitTokens, ...parsed.modelLimits.map(entry => entry.limitTokens)].some(limit => limit < LOW_LIMIT_TOKENS)

    const toggle = (key: 'enabled' | 'restore') => (id: string) => (
      <select
        id={id}
        className="dsh-session-autocompact-input"
        value={String(current[key])}
        disabled={locked}
        onChange={(event) => { edit({ [key]: event.target.value === 'true' }) }}
      >
        <option value="true">{t('on')}</option>
        <option value="false">{t('off')}</option>
      </select>
    )
    const tokens = (key: 'limitTokens' | 'retainTokens') => (id: string) => (
      <input
        id={id}
        className="dsh-session-autocompact-input"
        type="text"
        inputMode="numeric"
        value={current[key]}
        disabled={locked}
        onChange={(event) => { edit({ [key]: event.target.value }) }}
      />
    )

    return (
      <div className="dsh-session-autocompact-page" aria-busy={busy}>
        <section className="dsh-session-autocompact-group">
          <h3 className="dsh-session-autocompact-heading">{t('generalTitle')}</h3>
          <div className="dsh-session-autocompact-fields">
            <Field label={t('enabled')} hint={t('enabledHint')} control={toggle('enabled')} />
            <Field label={t('limitTokens')} hint={t('limitTokensHint')} invalid={limitError(current.limitTokens)} control={tokens('limitTokens')} />
            <Field
              label={t('retainTokens')}
              hint={t('retainTokensHint')}
              invalid={wholeNumber(current.retainTokens, 0) === undefined ? t('invalidNumber', { min: 0 }) : undefined}
              control={tokens('retainTokens')}
            />
            <Field label={t('restore')} hint={t('restoreHint')} control={toggle('restore')} />
          </div>
        </section>

        <section className="dsh-session-autocompact-group">
          <h3 className="dsh-session-autocompact-heading">{t('modelsTitle')}</h3>
          <p className="dsh-session-autocompact-hint">{t('modelsHint')}</p>
          {current.rows.length === 0
            ? <p className="dsh-session-autocompact-message">{t('modelsEmpty')}</p>
            : (
              <div className="dsh-session-autocompact-tablebox">
                <table className="dsh-session-autocompact-table">
                  <thead>
                    <tr><th>{t('columnModel')}</th><th>{t('columnRoute')}</th><th>{t('columnLimit')}</th><th /></tr>
                  </thead>
                  <tbody>
                    {current.rows.map((row, index) => {
                      const name = nameOf(row)
                      const invalid = limitError(row.limit)
                      return (
                        <tr key={routeKey(row.provider, row.model)}>
                          <td>{name ?? (models.status === 'ready' ? `${row.model} (${t('unavailable')})` : row.model)}</td>
                          <td><code>{`${row.provider}/${row.model}`}</code></td>
                          <td>
                            <input
                              className="dsh-session-autocompact-input"
                              type="text"
                              inputMode="numeric"
                              aria-label={`${t('columnLimit')} ${row.provider}/${row.model}`}
                              aria-invalid={invalid !== undefined}
                              value={row.limit}
                              disabled={locked}
                              onChange={(event) => { editRow(index, event.target.value) }}
                            />
                            {invalid === undefined ? null : <p className="dsh-session-autocompact-message" data-tone="error" role="status">{invalid}</p>}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="dsh-session-autocompact-button"
                              disabled={locked}
                              onClick={() => { edit({ rows: current.rows.filter((_row, at) => at !== index) }) }}
                            >{t('remove')}</button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          <div className="dsh-session-autocompact-actions">
            <Field
              label={t('addProvider')}
              control={id => (
                <select
                  id={id}
                  className="dsh-session-autocompact-input"
                  value={provider}
                  disabled={locked}
                  onChange={(event) => { setProvider(event.target.value); setModel('') }}
                >
                  <option value="">{t('choose')}</option>
                  {free.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                </select>
              )}
            />
            <Field
              label={t('addModel')}
              control={id => (
                <select
                  id={id}
                  className="dsh-session-autocompact-input"
                  value={addable ? model : ''}
                  disabled={locked || freeModels.length === 0}
                  onChange={(event) => { setModel(event.target.value) }}
                >
                  <option value="">{t('choose')}</option>
                  {freeModels.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
              )}
            />
            <button
              type="button"
              className="dsh-session-autocompact-button"
              disabled={locked || !addable}
              onClick={() => {
                edit({ rows: [...current.rows, { provider, model, limit: current.limitTokens }] })
                setModel('')
              }}
            >{t('add')}</button>
          </div>
          {models.status === 'loading' ? <p className="dsh-session-autocompact-hint">{t('catalogLoading')}</p> : null}
          {models.status === 'error'
            ? <p className="dsh-session-autocompact-message" data-tone="error" role="status">{t('catalogFailed', { message: models.error })}</p>
            : null}
          {models.failures.map(failure => (
            <p key={failure.id} className="dsh-session-autocompact-message" data-tone="error" role="status">
              {t('providerFailed', { provider: failure.name, message: failure.message })}
            </p>
          ))}
        </section>

        {low ? <p className="dsh-session-autocompact-message" role="status">{t('lowLimit')}</p> : null}
        {problem === undefined ? null : <p className="dsh-session-autocompact-message" data-tone="error" role="status">{t(problem)}</p>}
        {snapshot.writable ? null : <p className="dsh-session-autocompact-message">{t('readOnly')}</p>}
        {error === undefined ? null : <p className="dsh-session-autocompact-message" data-tone="error" role="status">{error}</p>}
        <div className="dsh-session-autocompact-actions">
          <button
            type="button"
            className="dsh-session-autocompact-button"
            data-tone="primary"
            disabled={locked || ops.length === 0 || problem !== undefined}
            onClick={() => { void save() }}
          >{t('save')}</button>
          <button
            type="button"
            className="dsh-session-autocompact-button"
            disabled={busy || draft === undefined}
            onClick={() => { setDraft(undefined); setError(undefined) }}
          >{t('discard')}</button>
        </div>
      </div>
    )
  }
}
