/**
 * The card of an external message in the chat: the badge, the name of the key, the way the message came and its text.
 *
 * @module dsh-session-peers/client/ExternalCard
 */

import { memo, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { holdInView } from './external-jump.ts'
import type { ExternalJump } from './external-jump.ts'
import type {} from './external-message.ts'
import { ExternalTag, Outside, VIA } from './External.tsx'
import type { LOCALE_NAMESPACE } from './locales.ts'
import { clock, MessageText } from './ui.tsx'

/** Props the renderer binds for the card. */
export type ExternalCardProps = PropsRuntime<'conversation.chat.node', 'external-message'> & PropsLocale<typeof LOCALE_NAMESPACE>

/**
 * Bind the card to the jumps of this browser tab.
 * @param jump - says which message the Human wants to see.
 * @returns the component of the `conversation.chat.node` entry.
 */
export function createExternalCard(jump: ExternalJump) {
  return memo(function ExternalCard({ node, t }: ExternalCardProps) {
    const { keyId, keyName, via, time, text } = node.data
    const textId = useId()
    const card = useRef<HTMLElement>(null)
    const body = useRef<HTMLDivElement>(null)
    const [whole, setWhole] = useState(false)
    const [isLong, setIsLong] = useState(false)
    const [flash, setFlash] = useState(false)
    const isWanted = useSyncExternalStore(jump.subscribe, () => jump.wanted === keyId)

    useEffect(() => {
      // The text is cut inside the frame, which keeps its padding.
      const element = body.current?.firstElementChild
      if (element == null || whole) return
      // How much ten lines hold depends on the width.
      const observer = new ResizeObserver(() => { setIsLong(element.scrollHeight > element.clientHeight + 1) })
      observer.observe(element)
      return () => { observer.disconnect() }
    }, [whole])

    useEffect(() => {
      if (!isWanted) return
      // The chat puts itself at its old position when it opens; the jump has to come after that.
      const frame = requestAnimationFrame(() => {
        jump.arrive()
        if (card.current === null) return
        holdInView(card.current)
        card.current.focus({ preventScroll: true })
        setFlash(true)
      })
      return () => { cancelAnimationFrame(frame) }
    }, [isWanted])

    const at = clock(time, Date.now())
    const { Icon, sent } = VIA[via]
    return (
      <article
        ref={card}
        className="dsh-session-peers-ext"
        data-via={via}
        data-flash={flash || undefined}
        tabIndex={-1}
        aria-label={t('externalLabel', { name: keyName, time: at })}
        onAnimationEnd={() => { setFlash(false) }}
      >
        <header>
          <Outside size={32} />
          <div>
            <div className="dsh-session-peers-ext-line"><ExternalTag t={t} /><b>{keyName}</b></div>
            <p className="dsh-session-peers-ext-source"><Icon size={13} /><span><b>{t(sent)}</b>{t('notByYou')}</span></p>
          </div>
          <time dateTime={new Date(time).toISOString()}>{at}</time>
        </header>
        <div ref={body} id={textId} className="dsh-session-peers-ext-text" data-cut={!whole}><MessageText t={t} text={text} /></div>
        {isLong
          ? (
            <div className="dsh-session-peers-ext-more">
              <button type="button" aria-expanded={whole} aria-controls={textId} onClick={() => { setWhole(!whole) }}>
                {t(whole ? 'showLess' : 'showAll')}<IconChevronDownOutlineRegular size={14} />
              </button>
            </div>
          )
          : null}
      </article>
    )
  })
}
