/**
 * One agent: what it works on, and everything it sent and received.
 *
 * @module dsh-session-peers/client/AgentView
 */

import { useEffect, useId } from 'react'
import { Button, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AgentView as Agent } from '../types.ts'
import { Avatar } from './Avatar.tsx'
import { LeaveIcon } from './icons.tsx'
import { FlowRow } from './MessageRow.tsx'
import { useSessionState } from './SessionName.tsx'
import { useThreads } from './threads-store.ts'
import type { Place, ThreadsStore } from './threads-store.ts'
import { activityText, asAuthor, Empty, Pending, titleOf, useUi } from './ui.tsx'

function Hero({ agent }: { readonly agent: Agent }) {
  const { t, now, links } = useUi()
  const { goal, currentTasks, cwd, model } = agent
  const state = useSessionState(agent.id)
  const isGone = state === 'archived' || state === 'missing'
  const tasks = currentTasks === null ? t('tasksUnknown') : currentTasks.length === 0 ? t('noTask') : undefined
  return (
    <>
      <div className="dsh-session-peers-hero">
        <Avatar who={asAuthor(agent)} size={52} activity={agent.activity} />
        <div>
          <h2>{titleOf(t, agent)}</h2>
          <p>{isGone ? t(state === 'archived' ? 'archivedSession' : 'unavailableSession') : activityText(t, agent, now)}</p>
        </div>
        {isGone
          ? null
          : (
            <Button className="dsh-session-peers-btn" variant="outline" icon={<LeaveIcon />} disabled={state === 'unknown'} onClick={() => { links.open(agent.id) }}>
              {t('openSession')}
            </Button>
          )}
      </div>
      <dl className="dsh-session-peers-profile">
        <dt>{t('goal')}</dt>
        <dd>{goal ?? <i>{t('goalUnknown')}</i>}</dd>
        <dt>{t('workingOn')}</dt>
        <dd>{tasks === undefined ? currentTasks?.map(task => <span key={task} className="dsh-session-peers-line">{task}</span>) : <i>{tasks}</i>}</dd>
        <dt>{t('folder')}</dt>
        <dd>{cwd ?? <i>{t('notKnown')}</i>}</dd>
        <dt>{t('model')}</dt>
        <dd>{model ?? <i>{t('notKnown')}</i>}</dd>
      </dl>
    </>
  )
}

/**
 * Render the view of one agent.
 * @param props.store - the store of the plugin.
 * @param props.id - Session id.
 * @param props.flow - filter of the messages.
 * @param props.onFlow - called with another filter.
 * @param props.onOpenThread - called with the thread of a post.
 * @returns the view.
 */
export function AgentView({ store, id, flow, onFlow, onOpenThread }: {
  readonly store: ThreadsStore
  readonly id: string
  readonly flow: Place['flow']
  readonly onFlow: (flow: Place['flow']) => void
  readonly onOpenThread: (id: string) => void
}) {
  const { t, agents } = useUi()
  const segments = useId()
  const loaded = useThreads(store, state => state.agents.get(id))
  useEffect(() => store.showAgent(id), [store, id])
  const agent = agents.get(id) ?? loaded?.data?.agent
  const entries = loaded?.data?.entries.filter(({ direction }) => flow === 'all' || flow === direction)
  return (
    <>
      {agent === undefined ? null : <Hero agent={agent} />}
      <div className="dsh-session-peers-bar">
        <b>{t('agentMessages')}</b>
        <SegmentedControl
          id={segments}
          className="dsh-session-peers-segments"
          label={t('messagesToShow')}
          value={flow}
          options={[{ value: 'all', label: t('all') }, { value: 'sent', label: t('sent') }, { value: 'received', label: t('received') }]}
          onChange={onFlow}
        />
      </div>
      <div id={`${segments}-${flow}-panel`} role="tabpanel" aria-labelledby={`${segments}-${flow}`}>
        {entries === undefined ? <Pending failure={loaded?.failure} onRetry={() => { void store.refresh() }} /> : null}
        {entries?.length === 0 ? <Empty text={t('noMessages')} /> : null}
        {entries?.map(entry => <FlowRow key={`${entry.direction} ${entry.id}`} entry={entry} onOpenThread={onOpenThread} />)}
        {loaded?.data?.more === true ? <p className="dsh-session-peers-note">{t('olderNotListed')}</p> : null}
      </div>
    </>
  )
}
