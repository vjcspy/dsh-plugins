/**
 * Browser copy of the one-time keys. It reads them only while a surface shows them, and only when the poll that runs
 * on every page says that they changed. A key itself is never here: only the dialog that made it has it.
 *
 * @module dsh-session-peers/client/keys-store
 */

import { useEffect, useSyncExternalStore } from 'react'
import { KEY_PATH, KEY_REVOKE_PATH, KEYS_PATH } from '../types.ts'
import type { CreateKeyBody, CreateKeyPayload, KeysPayload, KeyView, RevokeKeyBody, RevokeKeyPayload } from '../types.ts'
import { read, write } from './api.ts'
import type { Failure, Result } from './api.ts'
import type { RequestsStore } from './requests-store.ts'

/** A failed read changes no revision, so it is repeated by itself. */
const RETRY_MS = 2_500

/** What the lists and the dialog render. */
export interface KeysSnapshot {
  /** The last good answer; it stays when a later read fails. */
  readonly data: KeysPayload | undefined
  readonly failure: Failure | undefined
  /** The Session for which the dialog makes a key, undefined while it is closed. */
  readonly dialog: string | undefined
}

/** Shared state of the dialog, the page and every tab. */
export class KeysStore {
  private snapshot: KeysSnapshot = { data: undefined, failure: undefined, dialog: undefined }
  private readonly listeners = new Set<() => void>()
  private surfaces = 0
  private stop = (): void => {}
  private retry: ReturnType<typeof setTimeout> | undefined
  private reading = false
  /** Revision of the keys in the snapshot. */
  private loaded: string | undefined
  private readonly requests: RequestsStore

  /** @param requests - its poll carries the revision of the keys. */
  constructor(requests: RequestsStore) {
    this.requests = requests
  }

  /**
   * @param listener - called after each change.
   * @returns the disposer.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @returns the current immutable state. */
  readonly getSnapshot = (): KeysSnapshot => this.snapshot

  /**
   * Keep the keys current while at least one surface shows them.
   * @returns the disposer.
   */
  watch(): () => void {
    this.surfaces++
    if (this.surfaces === 1) this.stop = this.requests.subscribe(this.follow)
    this.follow()
    return () => {
      this.surfaces--
      if (this.surfaces > 0) return
      this.stop()
      clearTimeout(this.retry)
    }
  }

  /**
   * Open the dialog.
   * @param sessionId - the Session the key is for.
   */
  open(sessionId: string): void {
    this.update({ dialog: sessionId })
  }

  /** Close the dialog. */
  close(): void {
    this.update({ dialog: undefined })
  }

  /**
   * Make a key.
   * @param body - what the Human chose.
   * @returns the key, its text for the other tool, or the refusal.
   */
  async create(body: CreateKeyBody): Promise<Result<CreateKeyPayload>> {
    const result = await write<CreateKeyPayload>(KEY_PATH, body)
    if (result.ok) this.put(result.data.key)
    // The address on screen is not the one the host knows, so the form has to show the new one.
    else if (result.failure.code === 'ADDRESS_CHANGED') void this.read()
    return result
  }

  /**
   * Revoke a key.
   * @param id - id of the key.
   * @returns the key as it is now; a refusal has it too when the key was used or expired meanwhile.
   */
  async revoke(id: string): Promise<Result<RevokeKeyPayload>> {
    const body: RevokeKeyBody = { id }
    const result = await write<RevokeKeyPayload>(KEY_REVOKE_PATH, body)
    if (result.data !== undefined) this.put(result.data.key)
    return result
  }

  /** Read the keys at once, unless a read is on its way. */
  async read(): Promise<void> {
    if (this.reading) return
    this.reading = true
    const { revision } = this.requests.getSnapshot().keys
    const result = await read<KeysPayload>(KEYS_PATH)
    this.reading = false
    if (result.ok) {
      this.loaded = revision
      this.update({ data: result.data, failure: undefined })
      this.follow()
      return
    }
    this.update({ failure: result.failure })
    clearTimeout(this.retry)
    if (this.surfaces > 0) this.retry = setTimeout(() => { void this.read() }, RETRY_MS)
  }

  private readonly follow = (): void => {
    const { revision } = this.requests.getSnapshot().keys
    if (this.surfaces > 0 && revision !== undefined && revision !== this.loaded && this.snapshot.failure === undefined) void this.read()
  }

  /** Show a changed key at once; the next poll brings everything else. */
  private put(key: KeyView): void {
    const { data } = this.snapshot
    if (data !== undefined) {
      const isKnown = data.keys.some(({ id }) => id === key.id)
      this.update({ data: { ...data, keys: isKnown ? data.keys.map(other => other.id === key.id ? key : other) : [key, ...data.keys] } })
    }
    void this.requests.read()
  }

  private update(change: Partial<KeysSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change }
    for (const listener of this.listeners) listener()
  }
}

/**
 * Show the keys, and keep them current while the component is mounted.
 * @param store - the store of the plugin.
 * @param isVisible - false for a surface that is mounted but not on screen.
 * @returns the keys and the dialog.
 */
export function useKeys(store: KeysStore, isVisible = true): KeysSnapshot {
  useEffect(() => isVisible ? store.watch() : undefined, [store, isVisible])
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

/**
 * @param store - the store of the plugin.
 * @returns the Session for which the dialog makes a key, undefined while it is closed.
 */
export const useDialog = (store: KeysStore): string | undefined => useSyncExternalStore(store.subscribe, () => store.getSnapshot().dialog)

/**
 * @param key - a key.
 * @returns whether something can still happen with it: no tool used it, or its message is not with the agent yet.
 */
export function isWaiting({ state, message }: KeyView): boolean {
  if (state === 'open') return true
  if (message === null) return false
  // A failed message that the Human can still accept waits for him.
  return ['waits_for_run', 'sending', 'queued', 'awaiting_human'].includes(message.state) || (message.state === 'failed' && message.requestId !== null)
}
