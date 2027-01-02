/**
 * The text of a message in a card of the chat: ten lines, and the rest on request.
 *
 * @module dsh-session-peers/client/CutText
 */

import { useEffect, useId, useRef, useState } from 'react'
import { IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { MessageText } from './ui.tsx'
import type { Translate } from './ui.tsx'

/**
 * Render the text.
 * @param props.t - translator.
 * @param props.text - untrusted Markdown.
 * @returns the text, and the button when it is longer.
 */
export function CutText({ t, text }: { readonly t: Translate; readonly text: string }) {
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  const [whole, setWhole] = useState(false)
  const [isLong, setIsLong] = useState(false)

  useEffect(() => {
    // The text is cut inside the frame, which keeps its padding.
    const element = body.current?.firstElementChild
    if (element == null || whole) return
    // How much ten lines hold depends on the width.
    const observer = new ResizeObserver(() => { setIsLong(element.scrollHeight > element.clientHeight + 1) })
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [whole])

  return (
    <>
      <div ref={body} id={id} className="dsh-session-peers-ext-text" data-cut={!whole} data-long={isLong}><MessageText t={t} text={text} /></div>
      {isLong
        ? (
          <div className="dsh-session-peers-ext-more">
            <button type="button" aria-expanded={whole} aria-controls={id} onClick={() => { setWhole(!whole) }}>
              {t(whole ? 'showLess' : 'showAll')}<IconChevronDownOutlineRegular size={14} />
            </button>
          </div>
        )
        : null}
    </>
  )
}
