/**
 * Which files every Session wrote, from the results of the file tools. Shell commands, other programs
 * and the Human leave no trace here, so the index is a hint: an empty answer never means that nobody is
 * affected.
 *
 * @module dsh-session-peers/touches
 */

import { realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-tools'
import { isPeer } from './eligibility.ts'
import { TOUCH_AGE } from './store.ts'
import type { Store, Touch } from './store.ts'

const WRITE_DELAY = 5_000
/** Files of one Session in the index. */
const MAX_TOUCHES = 200
const HOUR = 3_600_000
/** Two writes of one file within this time are a collision. */
const COLLISION_WINDOW = 2 * HOUR

/** Part of every answer that uses the index. */
export const COVERAGE = 'Only changes by the file tools `write`, `edit` and `apply_patch` are recorded. Changes through shell commands or by the Human are not known, so an empty answer does not mean that nobody is affected.' as const

/** Another Session wrote a file that this Session wrote shortly before, or the other way round. */
export interface Collision {
  readonly path: string
  /** The other Session. */
  readonly session: string
  /** When the other Session wrote it. */
  readonly time: number
}

/** One write of a file, with the Session it belongs to. */
export interface Writer extends Touch {
  readonly session: string
}

/**
 * Bring a path into the form the file tools record: absolute, with symbolic links resolved. A file that
 * is gone keeps its name below the real directory.
 * @param path - absolute path.
 * @returns the recorded form.
 */
async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await canonical(parent), basename(path))
  }
}

/**
 * @param cwd - directory of a Session, when it has one.
 * @param files - paths as an agent or the Human wrote them.
 * @returns each path once, in the recorded form.
 */
export async function resolveFiles(cwd: string | undefined, files: readonly string[]): Promise<string[]> {
  return [...new Set(await Promise.all(files.map(file => canonical(resolve(cwd ?? sep, file)))))]
}

/** Follows the file tools of every agent. */
export class Touches {
  private readonly index: Map<string, readonly Touch[]>
  private readonly changed = new Set<string>()
  private readonly collisions = new Map<string, Collision[]>()
  /** When a pair of Sessions was last told about a file. */
  private readonly told = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly ctx: Context
  private readonly store: Store

  /**
   * @param ctx - plugin context that owns the listener.
   * @param store - keeps the index.
   * @param notices - live setting: whether collisions are announced.
   */
  constructor(ctx: Context, store: Store, notices: () => boolean) {
    this.ctx = ctx
    this.store = store
    this.index = store.touches()
    ctx.effect(() => () => this.flush(), 'dsh-session-peers: file index')
    ctx.on('tools/result', (exec, result) => {
      // Files of a remote target are other files, even when the paths are equal.
      if (result.isError || exec.agent === undefined || exec.host !== undefined) return undefined
      const written = writtenFiles(exec.name, result.value)
      if (written.length === 0) return undefined
      let root
      try {
        root = ctx.subagents.rootOf(exec.agent)
      } catch {
        // The tree of this agent is gone; nobody can be named.
        return undefined
      }
      if (isPeer(root.session.header)) this.record(root.id, exec.agent.id, written, notices())
      return undefined
    })
  }

  /**
   * @param path - recorded form of a file or directory.
   * @param since - oldest time to include.
   * @returns who wrote it or a file below it, newest first.
   */
  writers(path: string, since = Date.now() - TOUCH_AGE): Writer[] {
    const below = path.endsWith(sep) ? path : `${path}${sep}`
    return [...this.index].flatMap(([session, touches]) => touches
      .filter(touch => touch.time >= since && (touch.path === path || touch.path.startsWith(below)))
      .map(touch => ({ ...touch, session }))).sort((a, b) => b.time - a.time)
  }

  /**
   * @param since - oldest time to include.
   * @returns every file that two or more Sessions wrote, with its writers, newest first.
   */
  shared(since: number): Map<string, Writer[]> {
    const files = new Map<string, Writer[]>()
    for (const [session, touches] of this.index) {
      for (const touch of touches) {
        if (touch.time >= since) files.set(touch.path, [...files.get(touch.path) ?? [], { ...touch, session }])
      }
    }
    return new Map([...files].filter(([, writers]) => writers.length > 1)
      .map(([path, writers]) => [path, writers.sort((a, b) => b.time - a.time)]))
  }

  /**
   * @param session - Session id.
   * @returns the collisions it was not told about yet.
   */
  pending(session: string): readonly Collision[] {
    const limit = Date.now() - COLLISION_WINDOW
    return (this.collisions.get(session) ?? []).filter(({ time }) => time >= limit)
  }

  /**
   * Forget the collisions that a notice in the log of a Session covers.
   * @param session - Session id.
   * @param covered - what the notice names.
   */
  settle(session: string, covered: readonly Pick<Collision, 'path' | 'session'>[]): void {
    const left = this.pending(session).filter(collision => !isCovered(collision, covered))
    if (left.length === 0) this.collisions.delete(session)
    else this.collisions.set(session, left)
  }

  private record(session: string, agent: string, written: readonly Pick<Touch, 'path' | 'operation'>[], notices: boolean): void {
    const time = Date.now()
    for (const { path, operation } of written) {
      const others = notices ? this.writers(path, time - COLLISION_WINDOW).filter(other => other.path === path && other.session !== session) : []
      for (const other of others) this.collide(path, session, time, other)
      const kept = (this.index.get(session) ?? []).filter(touch => touch.path !== path && touch.time >= time - TOUCH_AGE)
      this.index.set(session, [{ path, time, operation, agent }, ...kept].slice(0, MAX_TOUCHES))
    }
    this.changed.add(session)
    this.timer ??= setTimeout(() => { void this.flush() }, WRITE_DELAY)
    this.timer.unref()
  }

  private collide(path: string, session: string, time: number, other: Writer): void {
    const key = JSON.stringify([...[session, other.session].sort(), path])
    for (const [known, at] of this.told) if (time - at >= HOUR) this.told.delete(known)
    if (this.told.has(key)) return
    this.told.set(key, time)
    this.collisions.set(session, [...this.pending(session), { path, session: other.session, time: other.time }])
    this.collisions.set(other.session, [...this.pending(other.session), { path, session, time }])
  }

  private async flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    const sessions = [...this.changed]
    this.changed.clear()
    for (const session of sessions) {
      try {
        await this.store.setTouches(session, this.index.get(session) ?? [])
      } catch (error) {
        this.ctx.logger.warn(`dsh-session-peers: the files of Session "${session}" were not stored`, error)
      }
    }
  }
}

/**
 * @param collision - a collision.
 * @param covered - what notices name.
 * @returns whether one of them names it.
 */
export function isCovered(collision: Collision, covered: readonly Pick<Collision, 'path' | 'session'>[]): boolean {
  return covered.some(({ path, session }) => path === collision.path && session === collision.session)
}

/** Read the files out of the validated value of a file tool; an unknown shape gives nothing. */
function writtenFiles(tool: string, value: unknown): Pick<Touch, 'path' | 'operation'>[] {
  if (typeof value !== 'object' || value === null) return []
  if (tool === 'write' || tool === 'edit') {
    return 'path' in value && typeof value.path === 'string' ? [{ path: value.path, operation: tool }] : []
  }
  if (tool !== 'apply_patch' || !('operations' in value) || !Array.isArray(value.operations)) return []
  return (value.operations as readonly { readonly kind: string; readonly changes?: readonly { readonly path: string; readonly after: string | null }[] }[])
    .flatMap(({ kind, changes }) => (changes ?? []).map(({ path, after }) => ({
      path, operation: kind === 'move' ? 'move' : after === null ? 'delete' : kind === 'add' ? 'write' : 'edit',
    } as const)))
}
