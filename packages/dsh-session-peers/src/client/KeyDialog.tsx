/**
 * The dialog that makes a key for another tool: first a form, then the text for the other tool.
 *
 * The key exists in this browser only while the second step is open. So that step asks before it closes without a
 * copy, and a copy that the browser refused leaves the text selected for the Human.
 *
 * @module dsh-session-peers/client/KeyDialog
 */

import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentType, ReactNode, SyntheticEvent } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import {
  Button, IconCheckOutlineRegular, IconClockOutlineRegular, IconCopyOutlineRegular, Modal, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { keyEnd } from '../types.ts'
import type { CreateKeyPayload, ErrorCode, ExternalReach } from '../types.ts'
import type { Failure } from './api.ts'
import { VIA } from './External.tsx'
import { DirectIcon } from './icons.tsx'
import { useDialog, useKeys } from './keys-store.ts'
import type { KeysStore } from './keys-store.ts'
import type { LOCALE_NAMESPACE, PeersLocaleKey } from './locales.ts'
import type { SessionLinks } from './session-links.ts'
import { clock, counted, UiProvider, useUi } from './ui.tsx'

/** Longest name the host takes. */
const MAX_NAME = 80
const COPIED_MS = 2_400

/** Shortcuts; every other number is as good. */
const HOURS = [
  { value: '1', text: 'oneHour' },
  { value: '24', text: 'oneDay' },
  { value: '168', text: 'sevenDays' },
] as const satisfies readonly { value: string; text: PeersLocaleKey }[]

/** Refusals that the Human can do something about, in his words. */
const REFUSED: Partial<Record<ErrorCode, PeersLocaleKey>> = {
  SESSION_REFUSED: 'keySessionRefused',
  TOO_MANY_KEYS: 'keyTooMany',
  EXTERNAL_OFF: 'keyOff',
  ADDRESS_CHANGED: 'keyAddressChanged',
}

/** Props the renderer binds for the dialog. */
export type KeyDialogProps = PropsLocale<typeof LOCALE_NAMESPACE>

function Choice({ group, chosen, Icon, title, children, disabled = false, onChoose }: {
  readonly group: string
  readonly chosen: boolean
  readonly Icon: ComponentType<IconProps>
  readonly title: string
  readonly children: ReactNode
  readonly disabled?: boolean
  readonly onChoose: () => void
}) {
  const id = useId()
  return (
    <label className="dsh-session-peers-choice">
      <Icon size={16} />
      <b>{title}</b>
      <input type="radio" name={group} checked={chosen} disabled={disabled} aria-describedby={id} onChange={onChoose} />
      <small id={id}>{children}</small>
    </label>
  )
}

function Form({ store, session, title, onMade }: {
  readonly store: KeysStore
  readonly session: string
  readonly title: string
  readonly onMade: (made: CreateKeyPayload) => void
}) {
  const { t, now } = useUi()
  const { data } = useKeys(store)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [isNameMissing, setIsNameMissing] = useState(false)
  const hoursInput = useRef<HTMLInputElement>(null)
  const [reusable, setReusable] = useState(false)
  const [hours, setHours] = useState('24')
  const [isHoursAsked, setIsHoursAsked] = useState(false)
  const [reach, setReach] = useState<ExternalReach>('this_machine')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure | undefined>(undefined)
  const internet = data?.allowed === 'internet' ? data.internet : null
  const isOff = data?.allowed === 'off'
  const isNumber = /^\d+$/.test(hours.trim()) && Number(hours) > 0
  const end = isNumber ? keyEnd(Number(hours), now) : null
  // An empty field is no mistake while the Human writes another number.
  const showsWrongHours = end === null && (hours.trim() !== '' || isHoursAsked)

  const submit = async (event: SyntheticEvent): Promise<void> => {
    event.preventDefault()
    if (name.trim() === '') {
      setIsNameMissing(true)
      input.current?.focus()
      return
    }
    if (end === null) {
      setIsHoursAsked(true)
      hoursInput.current?.focus()
      return
    }
    setBusy(true)
    setFailure(undefined)
    const result = await store.create({
      sessionId: session, name: name.trim(), reusable, validHours: Number(hours), reach,
      ...reach === 'internet' && internet !== null ? { address: internet.address } : {},
    })
    setBusy(false)
    if (result.ok) onMade(result.data)
    else setFailure(result.failure)
  }

  const known = failure?.code === undefined ? undefined : REFUSED[failure.code]
  return (
    <Modal
      open
      className="dsh-session-peers-key-dialog"
      contentClassName="dsh-session-peers-key-content"
      title={t('keyForTool')}
      closeLabel={t('close')}
      onClose={() => { store.close() }}
      footer={(
        <div className="dsh-session-peers-key-foot">
          <Button variant="outline" onClick={() => { store.close() }}>{t('cancel')}</Button>
          <Button className="dsh-session-peers-copy-main" type="submit" form={id} variant="primary" disabled={busy || isOff}>{t(busy ? 'creatingKey' : 'createKey')}</Button>
        </div>
      )}
    >
      <form id={id} className="dsh-session-peers-key-form" noValidate onSubmit={(event) => { void submit(event) }}>
        <p>{t('keyIntro', { title })}</p>
        {isOff ? <p className="dsh-session-peers-notice" role="status">{t('keyOff')}</p> : null}
        <div className="dsh-session-peers-field">
          <label htmlFor={`${id}-name`}>{t('keyName')}</label>
          <input
            ref={input}
            id={`${id}-name`}
            type="text"
            maxLength={MAX_NAME}
            autoComplete="off"
            placeholder={t('keyNameExample')}
            value={name}
            aria-invalid={isNameMissing}
            aria-describedby={`${id}-hint`}
            data-modal-autofocus
            onChange={(event) => {
              setName(event.target.value)
              setIsNameMissing(false)
            }}
          />
          <p id={`${id}-hint`} className={isNameMissing ? 'dsh-session-peers-error' : 'dsh-session-peers-hint'} role={isNameMissing ? 'alert' : undefined}>
            {t(isNameMissing ? 'keyNameMissing' : 'keyNameHint')}
          </p>
        </div>
        <fieldset className="dsh-session-peers-field">
          <legend>{t('agentMessages')}</legend>
          <div className="dsh-session-peers-choices" data-pair>
            <Choice group="count" chosen={!reusable} Icon={DirectIcon} title={t('oneMessage')} onChoose={() => { setReusable(false) }}>{t('oneMessageHint')}</Choice>
            <Choice group="count" chosen={reusable} Icon={IconClockOutlineRegular} title={t('untilExpires')} onChoose={() => { setReusable(true) }}>{t('untilExpiresHint')}</Choice>
          </div>
        </fieldset>
        <div className="dsh-session-peers-field">
          <label htmlFor={`${id}-hours`}>{t('validFor')}</label>
          <div className="dsh-session-peers-hours">
            <input
              ref={hoursInput}
              id={`${id}-hours`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={hours}
              aria-invalid={showsWrongHours}
              aria-describedby={`${id}-end`}
              onChange={(event) => {
                setHours(event.target.value)
                setIsHoursAsked(false)
              }}
            />
            {t('hours')}
            <span role="group" aria-label={t('validFor')}>
              {HOURS.map(({ value, text }) => <button key={value} type="button" aria-pressed={hours.trim() === value} onClick={() => { setHours(value) }}>{t(text)}</button>)}
            </span>
          </div>
          <p id={`${id}-end`} className={showsWrongHours ? 'dsh-session-peers-error' : 'dsh-session-peers-hint'} role={showsWrongHours ? 'alert' : undefined}>
            {end === null ? t(isNumber ? 'hoursTooMany' : 'hoursWrong') : t('keyEnds', { time: clock(end, now) })}
          </p>
        </div>
        <fieldset className="dsh-session-peers-field">
          <legend>{t('whoCanUse')}</legend>
          <div className="dsh-session-peers-choices">
            <Choice group="reach" chosen={reach === 'this_machine'} Icon={VIA.this_machine.Icon} title={t('thisComputer')} onChoose={() => { setReach('this_machine') }}>{t('thisComputerHint')}</Choice>
            <Choice
              group="reach"
              chosen={reach === 'internet'}
              Icon={VIA.internet.Icon}
              title={internet === null ? t('internet') : t('internetAddress', { address: internet.address })}
              disabled={internet === null}
              onChoose={() => { setReach('internet') }}
            >
              {data === undefined ? t('loadingData')
                : data.allowed !== 'internet' ? t('internetOff')
                  : internet === null ? t('internetUnknown')
                    : <>{t('internetHint')}{internet.confirmed ? null : <><br />{t('internetConfirm')}</>}</>}
            </Choice>
          </div>
        </fieldset>
        <p className={reusable ? 'dsh-session-peers-hint dsh-session-peers-standing' : 'dsh-session-peers-hint'}>{t(reusable ? 'keyPowerMany' : 'keyPower')}</p>
        {failure === undefined ? null : <p className="dsh-session-peers-error" role="alert">{known === undefined ? t('failed', { message: failure.message }) : t(known)}</p>}
      </form>
    </Modal>
  )
}

type Copied = 'prompt' | 'secret'

/** Select a text and bring it into view, so that the Human can copy it himself. */
function select(element: HTMLElement | null): void {
  if (element === null) return
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  element.scrollIntoView({ block: 'nearest' })
}

function Made({ store, made: { key, secret, prompt } }: { readonly store: KeysStore; readonly made: CreateKeyPayload }) {
  const { t, now } = useUi()
  const { data } = useKeys(store)
  const text = useRef<HTMLPreElement>(null)
  const secretText = useRef<HTMLSpanElement>(null)
  const main = useRef<HTMLButtonElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const [got, setGot] = useState(false)
  const [wantsToClose, setWantsToClose] = useState(false)
  const [flash, setFlash] = useState<Copied | undefined>(undefined)
  const [failed, setFailed] = useState<Copied | undefined>(undefined)
  const [atEnd, setAtEnd] = useState(false)
  // Without the list the key still waits: it was made a moment ago.
  const { state, messages } = data?.keys.find(({ id }) => id === key.id) ?? key
  // Nobody misses a key that no tool can use any more.
  const asks = wantsToClose && state === 'open'

  useEffect(() => {
    if (flash === undefined) return
    const timer = setTimeout(() => { setFlash(undefined) }, COPIED_MS)
    return () => { clearTimeout(timer) }
  }, [flash])
  useEffect(() => {
    if (failed === undefined || asks) return
    text.current?.focus({ preventScroll: true })
    select(failed === 'prompt' ? text.current : secretText.current)
  }, [failed, asks])
  useEffect(() => { if (asks) back.current?.focus() }, [asks])

  const succeed = (what: Copied): void => {
    setGot(true)
    setFailed(undefined)
    setFlash(what)
  }
  const copy = async (what: Copied): Promise<void> => {
    setFailed(undefined)
    if (await writeClipboard(what === 'prompt' ? prompt : secret)) succeed(what)
    else setFailed(what)
  }
  const goBack = (): void => {
    setWantsToClose(false)
    main.current?.focus()
  }
  const close = (): void => {
    if (asks) goBack()
    else if (got || state !== 'open') store.close()
    else setWantsToClose(true)
  }
  const measure = (): void => {
    const element = text.current
    if (element !== null) setAtEnd(element.scrollTop + element.clientHeight >= element.scrollHeight - 2)
  }
  useEffect(() => {
    const element = text.current
    if (element === null) return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [])

  const until = { time: clock(key.expiresAt, now) }
  const stateText = state !== 'open' ? t(state === 'used' ? 'keyArrived' : 'keyEnded')
    : !key.reusable ? t('keyWaits', until)
      : messages === 0 ? t('keyValid', until)
        : `${t('keyValid', until)} · ${counted(t, messages, 'arrivedOne', 'arrivedMany')}`

  const at = prompt.indexOf(secret)
  return (
    <Modal
      open
      className="dsh-session-peers-key-dialog"
      contentClassName="dsh-session-peers-key-content"
      title={t(key.reusable ? 'keyTitleMany' : 'keyTitle', { name: key.name })}
      closeLabel={t('close')}
      onClose={close}
      footer={(
        <>
          {asks
            ? (
              <div className="dsh-session-peers-key-foot" data-ask role="alertdialog" aria-label={t('closeAsk')}>
                <p>{t('closeAsk')}</p>
                <span>
                  <Button variant="outline" onClick={() => { store.close() }}>{t('closeAnyway')}</Button>
                  <Button ref={back} variant="primary" onClick={goBack}>{t('goBack')}</Button>
                </span>
              </div>
            )
            : null}
          <div className="dsh-session-peers-key-foot" hidden={asks}>
            {failed === undefined ? null : <p className="dsh-session-peers-error" role="alert">{t('copyFailed')}</p>}
            <Button onClick={() => { void copy('secret') }} icon={flash === 'secret' ? <IconCheckOutlineRegular size={14} /> : undefined}>
              {t(flash === 'secret' ? 'codeCopied' : 'copySecret')}
            </Button>
            <Button
              ref={main}
              className="dsh-session-peers-copy-main"
              variant="primary"
              icon={flash === 'prompt' ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
              data-modal-autofocus
              onClick={() => { void copy('prompt') }}
            >{t(flash === 'prompt' ? 'codeCopied' : 'copyPrompt')}</Button>
          </div>
        </>
      )}
    >
      <div className="dsh-session-peers-key-form" data-made>
        <p>{t('keyGive')}</p>
        <div className="dsh-session-peers-prompt" data-end={atEnd}>
          <pre
            ref={text}
            tabIndex={0}
            role="region"
            aria-label={t('promptLabel')}
            onScroll={measure}
            onCopy={() => {
              const copied = window.getSelection()?.toString() ?? ''
              if (copied.includes(secret)) succeed(copied.trim() === secret ? 'secret' : 'prompt')
            }}
          >{prompt.slice(0, at)}<span ref={secretText}>{secret}</span>{prompt.slice(at + secret.length)}</pre>
        </div>
        {state === 'open' ? <p>{t('keyOnce')}</p> : null}
        <p className="dsh-session-peers-wait" role="status">
          {state === 'open' ? <i /> : state === 'used' ? <IconCheckOutlineRegular size={14} /> : null}
          <span>{stateText}</span>
        </p>
      </div>
    </Modal>
  )
}

function Steps({ store, session, title }: { readonly store: KeysStore; readonly session: string; readonly title: string }) {
  const [made, setMade] = useState<CreateKeyPayload | undefined>(undefined)
  return made === undefined
    ? <Form store={store} session={session} title={title} onMade={setMade} />
    : <Made store={store} made={made} />
}

/**
 * Bind the dialog to the keys of this browser tab.
 * @param store - the store of the plugin.
 * @param links - knows the title of the Session.
 * @returns the component of the `shell.overlay` entry.
 */
export function createKeyDialog(store: KeysStore, links: SessionLinks) {
  return function KeyDialog({ t }: KeyDialogProps) {
    const session = useDialog(store)
    return session === undefined
      ? null
      : <UiProvider t={t} links={links}><Steps key={session} store={store} session={session} title={links.titleOf(session) ?? t('untitled')} /></UiProvider>
  }
}
