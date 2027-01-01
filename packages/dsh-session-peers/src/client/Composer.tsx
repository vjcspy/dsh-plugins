/**
 * Where the Human writes into a thread or starts one. Every marked recipient says what sending does to it,
 * and exactly these facts go to the Host with the post.
 *
 * @module dsh-session-peers/client/Composer
 */

import { useId, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, IconCloseOutlineRegular, IconPlusOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AgentView, Author } from '../types.ts'
import { Avatar } from './Avatar.tsx'
import { isNewThread, useThreads } from './threads-store.ts'
import type { Draft, ThreadsStore } from './threads-store.ts'
import { activityText, asAuthor, counted, titleOf, useUi } from './ui.tsx'
import type { Translate } from './ui.tsx'

const MAX_TEXT = 8_000
const MAX_TITLE = 120
/** From this length on the remaining room matters. */
const COUNT_FROM = 7_500

/** What sending does to one agent, in the words that the Human reads before he sends. */
function effectText(t: Translate, { activity, stoppedTurn, queuedInputs }: AgentView): string {
  const parts: string[] = []
  if (activity === 'not_loaded') parts.push(t('effectLoads'))
  if (typeof stoppedTurn === 'number') parts.push(t('effectStopped'))
  else if (stoppedTurn === 'unknown') parts.push(t('effectStopUnknown'))
  else if (activity === 'running' || activity === 'waiting_for_human') parts.push(t('effectNextStep'))
  else if (activity !== 'not_loaded') parts.push(t('effectWakes'))
  if (queuedInputs === 'unknown') parts.push(t('effectOlderUnknown'))
  else if (queuedInputs > 0) parts.push(counted(t, queuedInputs, 'effectOlderOne', 'effectOlderMany'))
  return parts.join(', ')
}

/** Who can get the post: the agents of the thread first, then everybody the Human added. */
function candidatesOf(draft: Draft, participants: readonly Author[], agents: ReadonlyMap<string, AgentView>) {
  const taking = participants.flatMap(author => author.kind === 'agent' ? [author.id] : [])
  return [...new Set([...taking, ...draft.to.keys()])].flatMap((id) => {
    const agent = agents.get(id)
    if (agent?.addressable !== true) return []
    // Who joins while the Human writes is offered, but not marked behind his back.
    return [{ agent, marked: draft.to.get(id) ?? (draft.text === '' && taking.includes(id)) }]
  })
}

function AddAgent({ agents, disabled, onAdd }: {
  readonly agents: readonly AgentView[]
  readonly disabled: boolean
  readonly onAdd: (id: string) => void
}) {
  const { t, now } = useUi()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLowerCase()
  return (
    <Menu
      open={open}
      portal
      side="top"
      maxVisibleRows={8}
      anchor={(
        <button
          type="button"
          className="dsh-session-peers-add"
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => { setOpen(!open); setQuery('') }}
        ><IconPlusOutlineRegular size={14} />{t('addAgent')}</button>
      )}
      search={{
        label: t('findAgent'), clearLabel: t('clearSearch'), value: query, onChange: setQuery, emptyMessage: t('noOtherAgent'), skipAutoFocusOnTouch: true,
      }}
      items={agents.filter(agent => titleOf(t, agent).toLowerCase().includes(wanted)).map(agent => ({
        id: agent.id,
        label: <span className="dsh-session-peers-option">{titleOf(t, agent)}<small>{activityText(t, agent, now)}</small></span>,
      }))}
      onSelect={(id) => { setOpen(false); onAdd(id) }}
      onClose={() => { setOpen(false) }}
    />
  )
}

/**
 * Render the composer of one thread.
 * @param props.store - the store that keeps the draft.
 * @param props.thread - thread id, or the key of a new thread.
 * @param props.participants - who takes part; they are marked at first.
 * @param props.onSent - called with the id of the thread after the post was stored.
 * @returns the composer.
 */
export function Composer({ store, thread, participants, onSent }: {
  readonly store: ThreadsStore
  readonly thread: string
  readonly participants: readonly Author[]
  readonly onSent: (threadId: string) => void
}) {
  const { t, agents } = useUi()
  const hintId = useId()
  // `draft` returns the same empty object as long as there is none.
  const draft = useThreads(store, () => store.draft(thread))
  const isNew = isNewThread(thread)
  const candidates = candidatesOf(draft, participants, agents)
  const marked = candidates.filter(candidate => candidate.marked).map(({ agent }) => agent)
  const offered = new Set(candidates.map(({ agent }) => agent.id))
  const others = [...agents.values()].filter(({ id, addressable }) => addressable && !offered.has(id))
  const ready = draft.text.trim() !== '' && draft.text.length <= MAX_TEXT && (!isNew || draft.title.trim() !== '')
  const marks = (): Map<string, boolean> => new Map([...draft.to, ...candidates.map(({ agent, marked }) => [agent.id, marked] as const)])

  const send = async (): Promise<void> => {
    if (!ready || draft.sending) return
    const sent = await store.send(thread, {
      ...isNew ? { title: draft.title.trim() } : { threadId: thread },
      text: draft.text,
      ...draft.files.length === 0 ? {} : { files: draft.files.map(({ path }) => path) },
      to: marked.map(({ id, stoppedTurn, queuedInputs }) => ({ sessionId: id, shown: { stoppedTurn, queuedInputs } })),
    })
    if (sent !== undefined) onSent(sent.thread.id)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return
    event.preventDefault()
    void send()
  }

  return (
    <div className="dsh-session-peers-composer" onKeyDown={onKeyDown} aria-busy={draft.sending}>
      {isNew
        ? (
          <input
            className="dsh-session-peers-composer-title"
            aria-label={t('threadTitle')}
            placeholder={t('threadTitle')}
            maxLength={MAX_TITLE}
            value={draft.title}
            readOnly={draft.sending}
            onChange={(event) => { store.edit(thread, { title: event.target.value }) }}
          />
        )
        : null}
      <textarea
        aria-label={t('yourMessage')}
        aria-describedby={hintId}
        placeholder={t('placeholder')}
        value={draft.text}
        readOnly={draft.sending}
        onChange={(event) => { store.edit(thread, { text: event.target.value, to: marks() }) }}
      />
      {draft.files.length === 0
        ? null
        : (
          <div className="dsh-session-peers-composer-files">
            {draft.files.map(({ path, label }) => (
              <span key={path} className="dsh-session-peers-chip" title={path}>
                {label}
                <button
                  type="button"
                  aria-label={t('removeFile', { file: label })}
                  disabled={draft.sending}
                  onClick={() => { store.edit(thread, { files: draft.files.filter(file => file.path !== path) }) }}
                ><IconCloseOutlineRegular size={12} /></button>
              </span>
            ))}
          </div>
        )}
      <div className="dsh-session-peers-composer-row">
        <span>{t('addressees')}</span>
        {candidates.map(({ agent, marked: isMarked }) => (
          <button
            key={agent.id}
            type="button"
            className="dsh-session-peers-to"
            aria-pressed={isMarked}
            aria-label={titleOf(t, agent)}
            title={titleOf(t, agent)}
            disabled={draft.sending}
            onClick={() => { store.edit(thread, { to: marks().set(agent.id, !isMarked) }) }}
          >
            <Avatar who={asAuthor(agent)} size={22} />
            <span className="dsh-session-peers-to-name">{titleOf(t, agent)}</span>
            {isMarked ? <small>{effectText(t, agent)}</small> : null}
          </button>
        ))}
        {others.length === 0
          ? null
          : <AddAgent agents={others} disabled={draft.sending} onAdd={(id) => { store.edit(thread, { to: marks().set(id, true) }) }} />}
        <Button className="dsh-session-peers-btn dsh-session-peers-composer-send" variant="primary" disabled={!ready || draft.sending} onClick={() => { void send() }}>
          {t(draft.sending ? 'sending' : marked.length === 0 ? 'saveOnly' : 'send')}
        </Button>
      </div>
      <p id={hintId} className={marked.length === 0 ? 'dsh-session-peers-composer-hint' : 'dsh-session-peers-composer-hint dsh-session-peers-composer-effects'}>
        {marked.length === 0
          ? t('nobody')
          : marked.map(agent => <span key={agent.id}><b>{titleOf(t, agent)}</b> {effectText(t, agent)}</span>)}
      </p>
      {draft.text.length < COUNT_FROM
        ? null
        : (
          <p className={draft.text.length > MAX_TEXT ? 'dsh-session-peers-composer-hint dsh-session-peers-error' : 'dsh-session-peers-composer-hint'} role="status">
            {draft.text.length > MAX_TEXT
              ? t('tooLong', { count: draft.text.length, max: MAX_TEXT })
              : `${draft.text.length} / ${MAX_TEXT}`}
          </p>
        )}
      {draft.failure === undefined
        ? null
        : (
          <p className="dsh-session-peers-composer-hint dsh-session-peers-error" role="alert">
            {t(draft.failure.code === undefined ? 'postNoAnswer' : 'postRefused', { message: draft.failure.message })}
          </p>
        )}
    </div>
  )
}
