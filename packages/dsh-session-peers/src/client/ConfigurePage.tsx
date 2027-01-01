/**
 * The configuration page: the two switches and the expiry time.
 *
 * The Plugins panel supplies the Host form, so the page owns no second write path. A switch is saved
 * at once; the number is saved with its button.
 *
 * @module dsh-session-peers/client/ConfigurePage
 */

import { useId, useState } from 'react'
import { Button, Input, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { LOCALE_NAMESPACE } from './RequestModal.tsx'

/** Props the renderer binds for this page. */
export type ConfigurePageProps = PropsRuntime<'plugins.row.config'> & PropsLocale<typeof LOCALE_NAMESPACE>

const TTL = { min: 5, max: 10_080, default: 1440 } as const

/**
 * Render the page, or its one-line summary on the plugin row.
 * @param props - translator, Host form and view kind from the Plugins panel.
 * @returns the page.
 */
export function ConfigurePage({ t, form, view }: ConfigurePageProps) {
  const ttlId = useId()
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  if (view === 'summary') return <>{t('summary')}</>
  const state = form?.state
  if (form === undefined || state === undefined || state.status === 'unavailable') {
    return <p className="dsh-session-peers-hint">{t('closed')}</p>
  }
  if (state.status === 'loading') return <p className="dsh-session-peers-hint">{t('loading')}</p>

  const value = state.value as { messaging?: unknown; announce?: unknown; requestTtlMinutes?: unknown } | undefined
  const saved = typeof value?.requestTtlMinutes === 'number' ? value.requestTtlMinutes : TTL.default
  const text = draft ?? String(saved)
  const minutes = /^\d{1,5}$/.test(text.trim()) ? Number(text) : Number.NaN
  const valid = minutes >= TTL.min && minutes <= TTL.max
  const locked = !state.writable || busy

  const save = async (key: 'messaging' | 'announce' | 'requestTtlMinutes', next: boolean | number): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      // The revision this render read: a write by someone else in between is refused, not overwritten.
      const accepted = await form.mutate([{ op: 'set', path: [key], value: next }], state.revision)
      if (key === 'requestTtlMinutes') setDraft(undefined)
      if (!accepted) setError(t('refused'))
    } catch (failure: unknown) {
      setError(t('failed', { message: failure instanceof Error ? failure.message : String(failure) }))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (key: 'messaging' | 'announce') => (
    <div className="dsh-session-peers-row">
      <div>
        <p className="dsh-session-peers-label">{t(key)}</p>
        <p className="dsh-session-peers-hint">{t(`${key}Hint`)}</p>
      </div>
      <Switch label={t(key)} checked={value?.[key] !== false} disabled={locked} onChange={(next) => { void save(key, next) }} />
    </div>
  )

  return (
    <div className="dsh-session-peers-page" aria-busy={busy}>
      {toggle('messaging')}
      {toggle('announce')}
      <div className="dsh-session-peers-row">
        <div>
          <label className="dsh-session-peers-label" htmlFor={ttlId}>{t('requestTtlMinutes')}</label>
          <p className="dsh-session-peers-hint">{t('requestTtlMinutesHint', TTL)}</p>
        </div>
        <div className="dsh-session-peers-number">
          <Input
            id={ttlId}
            inputMode="numeric"
            value={text}
            disabled={locked}
            aria-invalid={!valid}
            onChange={(event) => { setDraft(event.target.value) }}
          />
          <Button
            variant="outline"
            disabled={locked || !valid || minutes === saved}
            onClick={() => { void save('requestTtlMinutes', minutes) }}
          >{t('save')}</Button>
        </div>
      </div>
      {valid ? null : <p className="dsh-session-peers-error" role="status">{t('invalidMinutes', TTL)}</p>}
      {state.writable ? null : <p className="dsh-session-peers-hint">{t('readOnly')}</p>}
      {error === undefined ? null : <p className="dsh-session-peers-error" role="alert">{error}</p>}
    </div>
  )
}
