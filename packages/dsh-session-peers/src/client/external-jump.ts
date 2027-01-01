/**
 * The way from a used key to its message in the chat. The list of keys and the card live in different parts of the
 * page, and the card often exists only after the Session has opened, so it looks here by itself.
 *
 * @module dsh-session-peers/client/external-jump
 */

/** After this time the Human has gone on, and a chat that moves by itself would only disturb him. */
const GIVE_UP_MS = 15_000
/** A card that stayed in place for so long stays there by itself. */
const STILL_MS = 1_000
/** A chat that never comes to rest is left alone. */
const MAX_HOLD_MS = 5_000
const HUMAN_MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/**
 * Show a card at the top of the chat and keep it there until the chat is at rest. A chat that has just opened
 * follows its end with every change of its content, and it stops only after it has noticed that somebody scrolled.
 * @param card - the card, already in the document.
 */
export function holdInView(card: HTMLElement): void {
  const human = new AbortController()
  for (const type of HUMAN_MOVES) window.addEventListener(type, () => { human.abort() }, { capture: true, passive: true, signal: human.signal })
  const start = performance.now()
  let top = Number.NaN
  let since = start
  const step = (): void => {
    const now = performance.now()
    if (!(Math.abs(card.getBoundingClientRect().top - top) <= 1)) since = now
    if (human.signal.aborted || !card.isConnected || now - since > STILL_MS || now - start > MAX_HOLD_MS) {
      human.abort()
      return
    }
    card.scrollIntoView({ block: 'start', behavior: 'instant' })
    top = card.getBoundingClientRect().top
    requestAnimationFrame(step)
  }
  step()
}

/** Which external message the Human wants to see. */
export class ExternalJump {
  /** Key of the message, undefined when nobody waits for one. */
  wanted: string | undefined
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly uncover: () => void

  /** @param uncover - puts aside what would cover the chat, called when the card is there. */
  constructor(uncover: () => void) {
    this.uncover = uncover
  }

  /**
   * @param listener - called when another message is wanted.
   * @returns the function that removes it.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Ask for one message. Its card answers, now or when it gets mounted.
   * @param keyId - the key it was sent with.
   */
  to(keyId: string): void {
    this.set(keyId)
    this.timer = setTimeout(() => { this.set(undefined) }, GIVE_UP_MS)
  }

  /** The card is there and shows itself. */
  arrive(): void {
    this.set(undefined)
    this.uncover()
  }

  private set(wanted: string | undefined): void {
    clearTimeout(this.timer)
    this.wanted = wanted
    for (const listener of this.listeners) listener()
  }
}
