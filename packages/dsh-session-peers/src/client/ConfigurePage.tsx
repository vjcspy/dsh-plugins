/**
 * The configuration page: three switches, what keys for outside tools may do, the expiry time of requests and the
 * lifetime of threads.
 *
 * The Plugins panel supplies the Host form, so the page owns no second write path. A switch and a
 * choice are saved at once; a number is saved with its button.
 *
 * @module dsh-session-peers/client/ConfigurePage
 */

import { useId, useState } from 'react'
import { Button, Input, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ExternalSetting } from '../types.ts'
import type { LOCALE_NAMESPACE, PeersLocaleKey } from './locales.ts'
import type { Translate } from './ui.tsx'

/** Props the renderer binds for this page. */
export type ConfigurePageProps = PropsRuntime<'plugins.row.config'> & PropsLocale<typeof LOCALE_NAMESPACE>

/** Limits and defaults of the Host schema. */
const NUMBERS = {
  requestTtlMinutes: { min: 5, max: 10_080, default: 1440 },
  threadRetentionDays: { min: 1, max: 365, default: 30 },
} as const

type NumberKey = keyof typeof NUMBERS
type SwitchKey = 'messaging' | 'announce' | 'fileNotices'
type SettingKey = SwitchKey | NumberKey | 'externalMessages'

const EXTERNAL_TEXT = {
  off: 'externalOff', this_machine: 'externalHere', internet: 'externalEverywhere',
} as const satisfies Record<ExternalSetting, PeersLocaleKey>

function NumberSetting({ t, name, saved, locked, save }: {
  readonly t: Translate
  readonly name: NumberKey
  readonly saved: number
  readonly locked: boolean
  /** Resolves to whether the Host took an answer; the draft then gives way to the value of the Host. */
  readonly save: (key: NumberKey, next: number) => Promise<boolean>
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const limits = NUMBERS[name]
  const text = draft ?? String(saved)
  const value = /^\d{1,5}$/.test(text.trim()) ? Number(text) : Number.NaN
  const valid = value >= limits.min && value <= limits.max
  return (
    <>
      <div className="dsh-session-peers-row">
        <div>
          <label className="dsh-session-peers-label" htmlFor={id}>{t(name)}</label>
          <p className="dsh-session-peers-hint">{t(`${name}Hint`, limits)}</p>
        </div>
        <div className="dsh-session-peers-number">
          <Input
            id={id}
            inputMode="numeric"
            value={text}
            disabled={locked}
            aria-invalid={!valid}
            onChange={(event) => { setDraft(event.target.value) }}
          />
          <Button
            variant="outline"
            disabled={locked || !valid || value === saved}
            onClick={() => { void save(name, value).then((answered) => { if (answered) setDraft(undefined) }) }}
          >{t('save')}</Button>
        </div>
      </div>
      {valid ? null : <p className="dsh-session-peers-error" role="status">{t('invalidMinutes', limits)}</p>}
    </>
  )
}

/**
 * Render the page, or its one-line summary on the plugin row.
 * @param props - translator, Host form and view kind from the Plugins panel.
 * @returns the page.
 */
export function ConfigurePage({ t, form, view }: ConfigurePageProps) {
  const externalId = useId()
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  if (view === 'summary') return <>{t('summary')}</>
  const state = form?.state
  if (form === undefined || state === undefined || state.status === 'unavailable') {
    return <p className="dsh-session-peers-hint">{t('closed')}</p>
  }
  if (state.status === 'loading') return <p className="dsh-session-peers-hint">{t('loading')}</p>

  const value = state.value as Partial<Record<SettingKey, unknown>> | undefined
  const locked = !state.writable || busy

  const save = async (key: SettingKey, next: boolean | number | string): Promise<boolean> => {
    setBusy(true)
    setError(undefined)
    try {
      // The revision this render read: a write by someone else in between is refused, not overwritten.
      const accepted = await form.mutate([{ op: 'set', path: [key], value: next }], state.revision)
      if (!accepted) setError(t('refused'))
      return true
    } catch (failure: unknown) {
      setError(t('failed', { message: failure instanceof Error ? failure.message : String(failure) }))
      return false
    } finally {
      setBusy(false)
    }
  }
  const toggle = (key: SwitchKey) => (
    <div className="dsh-session-peers-row">
      <div>
        <p className="dsh-session-peers-label">{t(key)}</p>
        <p className="dsh-session-peers-hint">{t(`${key}Hint`)}</p>
      </div>
      <Switch label={t(key)} checked={value?.[key] !== false} disabled={locked} onChange={(next) => { void save(key, next) }} />
    </div>
  )
  const number = (key: NumberKey) => {
    const saved = value?.[key]
    return <NumberSetting t={t} name={key} saved={typeof saved === 'number' ? saved : NUMBERS[key].default} locked={locked} save={save} />
  }

  return (
    <div className="dsh-session-peers-page" aria-busy={busy}>
      {toggle('messaging')}
      {toggle('announce')}
      {toggle('fileNotices')}
      <div className="dsh-session-peers-row">
        <div>
          <label className="dsh-session-peers-label" htmlFor={externalId}>{t('externalMessages')}</label>
          <p className="dsh-session-peers-hint">{t('externalMessagesHint')}</p>
        </div>
        <select
          id={externalId}
          className="dsh-session-peers-select"
          value={typeof value?.externalMessages === 'string' ? value.externalMessages : 'internet'}
          disabled={locked}
          onChange={(event) => { void save('externalMessages', event.target.value) }}
        >
          {Object.entries(EXTERNAL_TEXT).map(([option, text]) => <option key={option} value={option}>{t(text)}</option>)}
        </select>
      </div>
      {number('requestTtlMinutes')}
      {number('threadRetentionDays')}
      {state.writable ? null : <p className="dsh-session-peers-hint">{t('readOnly')}</p>}
      {error === undefined ? null : <p className="dsh-session-peers-error" role="alert">{error}</p>}
    </div>
  )
}
