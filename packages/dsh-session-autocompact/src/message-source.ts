/**
 * The `autocompact-restore` message source.
 *
 * A kind of its own keeps the message apart from the producers it quotes: `dsh-project-context`
 * reconciles every `project-rules` message as its own delivery, and a quoted prompt must never look
 * like a new `user` message.
 *
 * @module dsh-session-autocompact/message-source
 */

/** Source kind of the restore message. */
export const RESTORE_KIND = 'autocompact-restore'

/** Source of the one message that restores context after a compaction. */
export interface AutocompactRestoreSource {
  readonly kind: typeof RESTORE_KIND
  /** A one-off account shown without expanding the row. */
  readonly form: 'notice'
  /** Compaction this message belongs to; a checkpoint gets at most one. */
  readonly compactionId: string
  /** One-line account naming the restored blocks. */
  readonly summary: string
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'autocompact-restore': AutocompactRestoreSource
  }
}
