/**
 * What a Session is and what it is doing, from facts the host already keeps: the rows of `session_peers`
 * and the agents of the page. No model call, and an unloaded Session stays unloaded.
 *
 * @module dsh-session-peers/brief
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-goal'
import type { Session, SessionHeader } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-session-turn-outline'
import { queuedInputs } from './delivery.ts'
import type { Eligibility } from './eligibility.ts'
import { withoutKeys } from './peek.ts'
import type { PeerState, PeerStates } from './state.ts'
import type { Writer } from './touches.ts'
import type { Activity, AgentView, FileOperation } from './types.ts'

/** States in the order of the list. */
const STATE_ORDER: readonly Activity[] = ['running', 'waiting_for_human', 'idle', 'stopped_by_human', 'not_loaded']

/** One Session of the list; a fact the host does not know is `null`. */
export interface PeerRow {
  readonly session_id: string
  readonly title: string | null
  readonly state: Activity
  readonly cwd: string | null
  readonly model: string | null
  readonly goal: string | null
  readonly current_tasks: string[] | null
  readonly last_prompt: string | null
  readonly last_reply: string | null
  readonly last_activity: string | null
  /** Only when the list was asked for a file: what this Session wrote there, newest first. */
  readonly file_changes?: readonly { readonly path: string; readonly operation: FileOperation; readonly time: string }[]
}

const FIELD_LIMIT = 200
const TASK_LIMIT = 3
const FILE_LIMIT = 5

/** `timeline` belongs to an experimental package, so its key is not typed here. */
const KEYS = ['title', 'goal', 'turnOutline', 'sessionListMetadata', 'modelSelection', 'timeline'] as unknown as
  readonly ['title', 'goal', 'turnOutline', 'sessionListMetadata', 'modelSelection']

function field(text: string | null | undefined): string | null {
  const line = withoutKeys(text ?? '').replace(/\s+/g, ' ').trim()
  if (line.length === 0) return null
  return line.length > FIELD_LIMIT ? `${line.slice(0, FIELD_LIMIT - 1)}…` : line
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null ? value as Readonly<Record<string, unknown>> : undefined
}

/** Titles of the active tasks without a child, or `null` for a view this module does not know. */
function activeTasks(view: unknown): string[] | null {
  const trees = record(view)?.['trees']
  if (!Array.isArray(trees)) return null
  const titles: string[] = []
  for (const tree of trees) {
    const tasks = record(tree)?.['tasks']
    if (!Array.isArray(tasks)) return null
    const rows = tasks.map(record)
    const parents = new Set(rows.map(task => task?.['parent']))
    for (const task of rows) {
      const title = task?.['title']
      if (task?.['status'] !== 'active' || parents.has(task['id']) || typeof title !== 'string') continue
      const line = field(title)
      if (line !== null) titles.push(line)
    }
  }
  return titles.slice(0, TASK_LIMIT)
}

/** Builds the rows of the list. */
export class Briefs {
  private readonly ctx: Context
  private readonly states: PeerStates
  private readonly eligibility: Eligibility

  /**
   * @param ctx - plugin context.
   * @param states - reader of the plugin's own Session facts.
   * @param eligibility - decides which Sessions the list may show.
   */
  constructor(ctx: Context, states: PeerStates, eligibility: Eligibility) {
    this.ctx = ctx
    this.states = states
    this.eligibility = eligibility
  }

  /**
   * @param subject - a loaded Session, or the header of a stored one.
   * @returns its title, or `null` when it has none or the host does not know it.
   */
  title(subject: Session | SessionHeader): string | null {
    return ('header' in subject
      ? this.ctx.sessionProjections.getProjections(subject, ['title'])
      : this.ctx.sessionProjections.getProjectionsFromCache(subject, ['title']))?.values.title ?? null
  }

  /**
   * @param header - header of a loaded or stored Session.
   * @param agent - its agent when it is loaded.
   * @returns what the page shows about it, without reading its log.
   */
  view(header: SessionHeader, agent: Agent | undefined): AgentView {
    return this.read(header, agent).view
  }

  /**
   * List the Sessions a caller can address.
   * @param caller - the calling agent, which is left out.
   * @param includeUnloaded - adds the stored Sessions.
   * @param writers - present when only Sessions that wrote a certain file are wanted; adds the stored ones too.
   * @param signal - cancellation of the stored list.
   * @returns the rows: running first, then waiting, idle, stopped and unloaded; the latest first in each group.
   */
  async list(caller: Agent, includeUnloaded: boolean, writers: readonly Writer[] | undefined, signal: AbortSignal): Promise<PeerRow[]> {
    const stored = includeUnloaded || (writers?.length ?? 0) > 0 ? await this.ctx.sessionQuery.listSessions(signal) : []
    signal.throwIfAborted()
    const rows: { readonly row: PeerRow; readonly time: number }[] = []
    const add = (header: SessionHeader, agent: Agent | undefined): void => {
      const wrote = writers?.filter(({ session }) => session === header.id)
      if (header.id === caller.id || wrote?.length === 0) return
      const { view, outline } = this.read(header, agent)
      if (!view.addressable) return
      rows.push({
        time: view.lastActivity ?? 0,
        row: {
          session_id: header.id,
          title: view.title,
          state: view.activity,
          cwd: view.cwd,
          model: view.model,
          goal: view.goal,
          current_tasks: view.currentTasks === null ? null : [...view.currentTasks],
          last_prompt: field(outline?.findLast(turn => turn.prompt.length > 0)?.prompt),
          last_reply: field(outline?.findLast(turn => turn.response.length > 0)?.response),
          last_activity: view.lastActivity === null ? null : new Date(view.lastActivity).toISOString(),
          ...wrote === undefined ? {} : {
            file_changes: wrote.slice(0, FILE_LIMIT).map(({ path, operation, time }) => ({ path, operation, time: new Date(time).toISOString() })),
          },
        },
      })
    }
    const loaded = new Map(this.ctx.agents.list().map(agent => [agent.session.id, agent]))
    for (const agent of loaded.values()) add(agent.session.header, agent)
    for (const { header } of stored) if (!loaded.has(header.id)) add(header, undefined)
    const rank = (row: PeerRow): number => STATE_ORDER.indexOf(row.state)
    return rows.sort((a, b) => rank(a.row) - rank(b.row) || b.time - a.time).map(({ row }) => row)
  }

  private read(header: SessionHeader, agent: Agent | undefined) {
    const peer = agent === undefined ? this.states.stored(header).peer : this.states.of(agent.session)
    const values = (agent === undefined
      ? this.ctx.sessionProjections.getProjectionsFromCache(header, KEYS)
      : this.ctx.sessionProjections.getProjections(agent.session, KEYS))?.values ?? {}
    const selection = agent?.model.current() ?? values.modelSelection?.next ?? values.modelSelection?.lastUsed
    const activity = this.activity(agent, peer)
    const view: AgentView = {
      id: header.id,
      title: field(values.title),
      activity,
      step: activity === 'running' || activity === 'waiting_for_human' ? peer?.step ?? null : null,
      lastActivity: peer?.lastActivity ?? values.sessionListMetadata?.lastPromptAt ?? null,
      goal: field(values.goal?.goal?.objective),
      currentTasks: activeTasks((values as Readonly<Record<string, unknown>>)['timeline']),
      cwd: header.cwd ?? null,
      model: selection === undefined || selection === null ? null : `${selection.provider}/${selection.model}`,
      addressable: !this.eligibility.isArchived(header.id)
        && this.eligibility.isAddressable(header, peer, values.sessionListMetadata?.blank),
      stoppedTurn: agent === undefined ? (peer === undefined ? 'unknown' : peer.stoppedTurn) : this.states.stoppedTurn(agent),
      queuedInputs: agent === undefined ? 'unknown' : queuedInputs(agent),
    }
    return { view, outline: values.turnOutline }
  }

  private activity(agent: Agent | undefined, peer: PeerState | undefined): Activity {
    if (agent === undefined) return 'not_loaded'
    if (this.states.isWaiting(agent)) return 'waiting_for_human'
    if (agent.status === 'running') return 'running'
    return peer?.lastTurnEnd === 'user_stop' ? 'stopped_by_human' : 'idle'
  }
}
