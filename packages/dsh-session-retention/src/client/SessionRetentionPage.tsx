/**
 * The Configure page: the three settings, the last run, and the clean-up with its preview.
 *
 * The Plugins panel supplies the form (`form.state` and `form.mutate`), so the page has no second way to
 * write a setting. A clean-up is bound to the preview that the page shows: the Host works through exactly
 * that list. The button needs two clicks, because a deletion cannot be undone.
 *
 * @module dsh-session-retention/client/SessionRetentionPage
 */

import { useEffect, useId, useMemo, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { Preview, ReportPayload, RunReport } from '../types.ts'
import {
  FIELD_KEYS, draftFrom, formatBytes, invalidFields, overriddenFields, pendingOps, settingsFrom,
} from './retention-page-controller.ts'
import type { FieldKey, RetentionDraft } from './retention-page-controller.ts'

/** Locale namespace this page's copy is registered under. */
export const PAGE_LOCALE_NAMESPACE = 'dshSessionRetention'

/** The report; `?preview=1` also freezes a review. */
const REPORT_PATH = '/api/dsh-session-retention/report'
/** Starts the clean-up of a review. */
const SWEEP_PATH = '/api/dsh-session-retention/sweep'
/** How often the page reads the progress of a run. */
const POLL_MS = 2000

/** Style element id, so a hot reload replaces instead of stacking. */
const STYLE_ID = 'dsh-session-retention-page'

/** The page's stylesheet: layout and control chrome only, all values tokenised with a fallback. */
const PAGE_CSS = `
.dsh-session-retention-page { display: flex; flex-direction: column; gap: 18px; }
.dsh-session-retention-group { display: flex; flex-direction: column; gap: 10px; }
.dsh-session-retention-heading { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; opacity: .62; }
.dsh-session-retention-fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
.dsh-session-retention-field { display: flex; flex-direction: column; gap: 4px; }
.dsh-session-retention-fieldhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dsh-session-retention-label { font-size: 12px; font-weight: 500; }
.dsh-session-retention-reset { padding: 0; border: 0; background: none; color: inherit; font: inherit; font-size: 11px; opacity: .7; cursor: pointer; text-decoration: underline; }
.dsh-session-retention-reset:disabled { opacity: .35; cursor: default; }
.dsh-session-retention-input { box-sizing: border-box; width: 100%; padding: 6px 8px; border: 1px solid var(--dsw-color-border, #3c3c3c); border-radius: 6px; background: var(--dsw-color-surface-raised, transparent); color: inherit; font: inherit; }
.dsh-session-retention-input:disabled { opacity: .55; }
.dsh-session-retention-hint { font-size: 11px; opacity: .68; }
.dsh-session-retention-invalid { font-size: 11px; color: var(--dsw-color-danger, #e5534b); }
.dsh-session-retention-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.dsh-session-retention-button { padding: 5px 11px; border: 1px solid var(--dsw-color-border, #3c3c3c); border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.dsh-session-retention-button:disabled { opacity: .5; cursor: default; }
.dsh-session-retention-button[data-tone="primary"] { border-color: var(--dsw-color-accent, #4c8dff); color: var(--dsw-color-accent, #4c8dff); }
.dsh-session-retention-button[data-tone="danger"] { border-color: var(--dsw-color-danger, #e5534b); color: var(--dsw-color-danger, #e5534b); }
.dsh-session-retention-stats { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); }
.dsh-session-retention-stat { display: flex; flex-direction: column; gap: 2px; }
.dsh-session-retention-statlabel { font-size: 11px; opacity: .62; }
.dsh-session-retention-statvalue { font-size: 15px; font-weight: 600; }
.dsh-session-retention-message { margin: 0; font-size: 12px; }
.dsh-session-retention-list { margin: 0; padding-left: 18px; font-size: 12px; }
.dsh-session-retention-message[data-tone="error"] { color: var(--dsw-color-danger, #e5534b); }
`

/**
 * Install the page stylesheet once.
 * @returns the disposer removing it.
 */
export function installPageStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  const existing = document.getElementById(STYLE_ID)
  existing?.remove()
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = PAGE_CSS
  document.head.append(element)
  return () => { element.remove() }
}

/** A refusal that carries the Host's own error code. */
class RouteRefusal extends Error {
  /** The Host's error code, such as `PREVIEW_EXPIRED`. */
  readonly code: string

  /**
   * @param code - the Host's error code.
   * @param message - the Host's message.
   */
  constructor(code: string, message: string) {
    super(message)
    this.name = 'RouteRefusal'
    this.code = code
  }
}

/**
 * Call one of the plugin's routes.
 * @param path - the pathname, query included.
 * @param init - fetch options.
 * @returns the report.
 */
async function callRoute(path: string, init: RequestInit = {}): Promise<ReportPayload> {
  const response = await fetch(path, { credentials: 'same-origin', ...init })
  const body = await response.json().catch(() => undefined) as
    { readonly data?: ReportPayload; readonly error?: { readonly code: string; readonly message: string } } | undefined
  if (response.ok && body?.data !== undefined) return body.data
  const status = `HTTP ${String(response.status)}`
  throw new RouteRefusal(body?.error?.code ?? status, body?.error?.message ?? status)
}

/** Two-choice labels for a boolean field. */
interface BooleanChoices {
  readonly enabled: string
  readonly disabled: string
}

/** What one rendered field needs. */
interface RetentionFieldProps {
  /** Visible label. */
  readonly label: string
  /** One-line explanation. */
  readonly hint: string
  /** Draft text this control renders. */
  readonly value: string
  /** Boolean fields render a two-choice select instead of a text input. */
  readonly choices?: BooleanChoices
  /** Whether every control is read-only. */
  readonly disabled: boolean
  /** Whether a user-layer entry already overrides this field. */
  readonly overridden: boolean
  /** Why the draft must not be saved. */
  readonly invalid: string | undefined
  /** Copy for the inherited option and the reset control. */
  readonly labels: { readonly inherited: string; readonly reset: string }
  /** Stage new draft text. */
  readonly onChange: (value: string) => void
  /** Stage a clear, so the field re-inherits the composition layer. */
  readonly onReset: () => void
}

/**
 * Render one field: a two-choice select for a boolean, a text input for a number.
 * @param props - the field's copy, its staged text, and its edit actions.
 * @returns the labelled control.
 */
function RetentionField(props: RetentionFieldProps) {
  const id = useId()
  return (
    <div className="dsh-session-retention-field">
      <div className="dsh-session-retention-fieldhead">
        <label className="dsh-session-retention-label" htmlFor={id}>{props.label}</label>
        {props.overridden
          ? <button type="button" className="dsh-session-retention-reset" disabled={props.disabled} onClick={props.onReset}>{props.labels.reset}</button>
          : null}
      </div>
      {props.choices === undefined
        ? (
          <input
            id={id}
            className="dsh-session-retention-input"
            type="text"
            inputMode="numeric"
            value={props.value}
            disabled={props.disabled}
            aria-invalid={props.invalid !== undefined}
            onChange={(event) => { props.onChange(event.target.value) }}
          />
        )
        : (
          <select
            id={id}
            className="dsh-session-retention-input"
            value={props.value}
            disabled={props.disabled}
            aria-invalid={props.invalid !== undefined}
            onChange={(event) => {
              if (event.target.value === '') props.onReset()
              else props.onChange(event.target.value)
            }}
          >
            <option value="">{props.labels.inherited}</option>
            <option value="true">{props.choices.enabled}</option>
            <option value="false">{props.choices.disabled}</option>
          </select>
        )}
      {props.invalid === undefined
        ? <span className="dsh-session-retention-hint">{props.hint}</span>
        : <span className="dsh-session-retention-invalid" role="status">{props.invalid}</span>}
    </div>
  )
}

/** One labelled statistic. */
interface StatProps {
  /** Copy above the value. */
  readonly label: string
  /** The rendered value. */
  readonly value: string
}

/**
 * Render one statistic.
 * @param props - its label and value.
 * @returns the statistic block.
 */
function Stat(props: StatProps) {
  return (
    <div className="dsh-session-retention-stat">
      <span className="dsh-session-retention-statlabel">{props.label}</span>
      <span className="dsh-session-retention-statvalue">{props.value}</span>
    </div>
  )
}

/** Props the renderer binds for this page. */
export type SessionRetentionPageProps =
  PropsRuntime<'plugins.row.config'>
  & PropsLocale<typeof PAGE_LOCALE_NAMESPACE>

/** The page's own translate function. */
type Translate = SessionRetentionPageProps['t']

function failureText(t: Translate, error: unknown): string {
  if (error instanceof RouteRefusal && error.code === 'PREVIEW_EXPIRED') return t('previewExpired')
  if (error instanceof RouteRefusal && error.code === 'SWEEP_BUSY') return t('busy')
  return t('failed', { message: error instanceof Error ? error.message : String(error) })
}

/**
 * Render the numbers of the last run.
 * @param props - the run, the open clean-ups and the texts.
 * @returns the statistics with the reasons below them.
 */
function LastRun({ run, pending, t }: { readonly run: RunReport | null; readonly pending: ReportPayload['pending']; readonly t: Translate }) {
  return (
    <>
      <div className="dsh-session-retention-stats">
        {run === null
          ? null
          : (
            <>
              <Stat label={t('statArchived')} value={String(run.archived)} />
              <Stat label={t('statDeleted')} value={`${String(run.deletedChats)} (${formatBytes(run.deletedBytes)})`} />
              <Stat label={t('statPinned')} value={String(run.kept.pinned)} />
              <Stat label={t('statInUse')} value={String(run.kept.inUse)} />
              <Stat label={t('statLoaded')} value={String(run.kept.loaded)} />
              <Stat label={t('statWaiting')} value={String(run.kept.waiting)} />
              <Stat label={t('statChanged')} value={String(run.kept.changed)} />
              <Stat label={t('statFailed')} value={String(run.failed)} />
            </>
          )}
        {pending.chats === 0 ? null : <Stat label={t('statPending')} value={String(pending.chats)} />}
      </div>
      <p className="dsh-session-retention-hint">{run === null ? t('lastRunNever') : t('lastRunAt', { time: new Date(run.finishedAt).toLocaleString() })}</p>
      {run === null || run.kept.loaded === 0 ? null : <p className="dsh-session-retention-hint">{t('loadedHint')}</p>}
      {run?.interrupted === true ? <p className="dsh-session-retention-message">{t('lastRunInterrupted')}</p> : null}
      {run === null || run.error === null ? null : <p className="dsh-session-retention-message" data-tone="error">{t('lastRunError', { message: run.error })}</p>}
      {run === null || run.reason === null ? null : <p className="dsh-session-retention-message" data-tone="error">{t('failedReason', { message: run.reason })}</p>}
      {pending.reason === null ? null : <p className="dsh-session-retention-message" data-tone="error">{t('pendingReason', { message: pending.reason })}</p>}
    </>
  )
}

/**
 * Render what a confirmation would do.
 * @param props - the review and the texts.
 * @returns the numbers and the chats that were used last.
 */
function Review({ review, t }: { readonly review: Preview; readonly t: Translate }) {
  return (
    <>
      <div className="dsh-session-retention-stats">
        <Stat label={t('previewArchive')} value={String(review.archive.chats)} />
        <Stat label={t('previewDelete')} value={String(review.delete.chats)} />
        <Stat label={t('previewDirectories')} value={String(review.delete.sessions)} />
        <Stat label={t('previewSize')} value={formatBytes(review.delete.bytes)} />
        <Stat label={t('statPinned')} value={String(review.kept.pinned.length)} />
        <Stat label={t('statInUse')} value={String(review.kept.inUse.length)} />
        <Stat label={t('statLoaded')} value={String(review.kept.loaded.length)} />
        <Stat label={t('statWaiting')} value={String(review.kept.waiting.length)} />
      </div>
      {review.kept.loaded.length === 0 ? null : <p className="dsh-session-retention-hint">{t('loadedHint')}</p>}
      {review.delete.latest.length === 0
        ? null
        : (
          <>
            <p className="dsh-session-retention-message">{t('latestTitle')}</p>
            <ul className="dsh-session-retention-list">
              {review.delete.latest.map(({ id, title, idleDays }) => (
                <li key={id}>{t('latestRow', { title: title ?? t('untitled'), days: idleDays })}</li>
              ))}
            </ul>
          </>
        )}
    </>
  )
}

/**
 * Render the page, or its one-liner when the panel asks for a summary.
 * @param props - the view asked for, the Host form, and the page's texts.
 * @returns the page.
 */
export function SessionRetentionPage(props: SessionRetentionPageProps) {
  const { t, form, view } = props
  const [draft, setDraft] = useState<RetentionDraft | undefined>(undefined)
  const [report, setReport] = useState<ReportPayload | undefined>(undefined)
  const [review, setReview] = useState<Preview | undefined>(undefined)
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState<'saving' | 'previewing' | 'starting' | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  const snapshot = form?.state
  const baseline = useMemo(() => settingsFrom(snapshot?.value), [snapshot?.value])
  const overridden = useMemo(() => overriddenFields(snapshot?.user), [snapshot?.user])
  const current = draft ?? draftFrom(baseline)
  const invalid = invalidFields(current)
  const ops = pendingOps(current, baseline)
  const running = report?.running ?? null
  const isRunning = running !== null

  useEffect(() => {
    if (view !== 'page') return () => {}
    let cancelled = false
    const read = async (): Promise<void> => {
      try {
        const next = await callRoute(REPORT_PATH)
        if (!cancelled) setReport(next)
      } catch (failure) {
        if (!cancelled) setError(failureText(t, failure))
      }
    }
    void read()
    const timer = isRunning ? setInterval(() => { void read() }, POLL_MS) : undefined
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [t, view, isRunning])

  if (view === 'summary') return <>{t('summary')}</>

  if (form === undefined || snapshot === undefined) {
    return <p className="dsh-session-retention-message">{t('unavailable')}</p>
  }

  const act = async (what: 'saving' | 'previewing' | 'starting', action: () => Promise<void>): Promise<void> => {
    setBusy(what)
    setArmed(false)
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      setError(failureText(t, failure))
    } finally {
      setBusy(undefined)
    }
  }

  const edit = (key: FieldKey, text: string): void => { setDraft({ ...current, [key]: text }) }

  const save = (): Promise<void> => act('saving', async () => {
    const accepted = await form.mutate(ops, snapshot.revision)
    // Either way the page shows the values of the Host again, and a review of other settings is void.
    setDraft(undefined)
    setReview(undefined)
    if (!accepted) setError(t('refused'))
  })

  const preview = (): Promise<void> => act('previewing', async () => {
    setReview(undefined)
    const next = await callRoute(`${REPORT_PATH}?preview=1`)
    setReport(next)
    setReview(next.preview)
  })

  const start = ({ previewId }: Preview): Promise<void> => act('starting', async () => {
    setReview(undefined)
    setReport(await callRoute(SWEEP_PATH, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ previewId }),
    }))
  })

  const writable = snapshot.writable === true
  const labels = { inherited: t('inherited'), reset: t('reset') }
  const choices = { enabled: t('on'), disabled: t('off') }
  const hints: Record<FieldKey, string> = {
    autoSweep: t('autoSweepHint'), archiveAfterDays: t('archiveAfterDaysHint'), deleteAfterDays: t('deleteAfterDaysHint'),
  }
  const counts = { archive: review?.archive.chats ?? 0, remove: review?.delete.chats ?? 0 }

  return (
    <div className="dsh-session-retention-page" aria-busy={busy !== undefined || isRunning}>
      {snapshot.status === 'loading' ? <p className="dsh-session-retention-message">{t('loading')}</p> : null}
      <section className="dsh-session-retention-group">
        <h3 className="dsh-session-retention-heading">{t('fieldsTitle')}</h3>
        <div className="dsh-session-retention-fields">
          {FIELD_KEYS.map((key) => {
            const problem = invalid.get(key)
            return (
              <RetentionField
                key={key}
                label={t(key)}
                hint={hints[key]}
                value={current[key]}
                {...(key === 'autoSweep' ? { choices } : {})}
                disabled={!writable || busy !== undefined}
                overridden={overridden.has(key)}
                invalid={problem === undefined ? undefined : t(problem === 'order' ? 'invalidOrder' : 'invalidRange')}
                labels={labels}
                onChange={(text) => { edit(key, text) }}
                onReset={() => { edit(key, '') }}
              />
            )
          })}
        </div>
        <p className="dsh-session-retention-hint">{t('policyHint')}</p>
        {writable ? null : <p className="dsh-session-retention-message">{t('readOnly')}</p>}
        <div className="dsh-session-retention-actions">
          <button
            type="button"
            className="dsh-session-retention-button"
            data-tone="primary"
            disabled={!writable || busy !== undefined || invalid.size > 0 || ops.length === 0}
            onClick={() => { void save() }}
          >{t('save')}</button>
          <button
            type="button"
            className="dsh-session-retention-button"
            disabled={draft === undefined || busy !== undefined}
            onClick={() => { setDraft(undefined); setError(undefined) }}
          >{t('discard')}</button>
        </div>
      </section>

      <section className="dsh-session-retention-group">
        <h3 className="dsh-session-retention-heading">{t('lastRunTitle')}</h3>
        {report === undefined
          ? <p className="dsh-session-retention-message">{t('loading')}</p>
          : <LastRun run={report.lastRun} pending={report.pending} t={t} />}
      </section>

      <section className="dsh-session-retention-group">
        <h3 className="dsh-session-retention-heading">{t('cleanupTitle')}</h3>
        {report?.confirmedAt === null && !isRunning ? <p className="dsh-session-retention-message">{t('notConfirmed')}</p> : null}
        {review === undefined ? null : <Review review={review} t={t} />}
        <div className="dsh-session-retention-actions">
          <button
            type="button"
            className="dsh-session-retention-button"
            disabled={busy !== undefined || isRunning}
            onClick={() => { void preview() }}
          >{review === undefined ? t('preview') : t('previewAgain')}</button>
          <button
            type="button"
            className="dsh-session-retention-button"
            data-tone="danger"
            disabled={busy !== undefined || isRunning || review === undefined}
            onClick={(event) => {
              // The second half of a double click must not count as the confirmation.
              if (review === undefined || event.detail > 1) return
              if (armed) void start(review)
              else setArmed(true)
            }}
          >{armed ? t('confirmAgain', counts) : t('confirm')}</button>
        </div>
        {armed ? <p className="dsh-session-retention-message" role="status">{t('confirmHint', counts)}</p> : null}
        {busy === 'previewing' ? <p className="dsh-session-retention-message" role="status">{t('previewLoading')}</p> : null}
        {running === null
          ? null
          : (
            <p className="dsh-session-retention-message" role="status">
              {running.total === null ? t('runReading') : t('runProgress', { done: running.done, total: running.total })}
            </p>
          )}
        {error === undefined ? null : <p className="dsh-session-retention-message" data-tone="error" role="status">{error}</p>}
      </section>
    </div>
  )
}
