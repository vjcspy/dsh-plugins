/**
 * The card of a message from another Session in the chat: what it is, who sent it as a link to that Session, where it
 * belongs, and its text. It is the sibling of the card of an external message and has the same frame.
 *
 * @module dsh-session-peers/client/PeerCard
 */

import { memo, useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LetterKind } from '../envelope.ts'
import { CutText } from './CutText.tsx'
import { DirectIcon, IncomingIcon, ThreadsIcon } from './icons.tsx'
import type { LOCALE_NAMESPACE, PeersLocaleKey } from './locales.ts'
import type { PeerLetter } from './peer-message.ts'
import type { SessionLinks } from './session-links.ts'
import { AuthorChip } from './SessionName.tsx'
import { asAuthor, CardProvider, clock, Sentence, titleOf, useUi } from './ui.tsx'

/** Props the renderer binds for the card. */
export type PeerCardProps = PropsRuntime<'conversation.chat.node', 'peer-message'> & PropsLocale<typeof LOCALE_NAMESPACE>

/** What the card needs from the plugin. */
export interface PeerCardDeps {
  readonly links: SessionLinks
  /** Shows one thread on the page. */
  readonly openThread: (id: string) => void
}

const KIND_TAG = {
  question: 'kindQuestion',
  answer: 'kindAnswer',
  info: 'tagInfo',
  thread: 'tagThread',
  last_words: 'tagLastWords',
  message: 'tagMessage',
} as const satisfies Record<LetterKind, PeersLocaleKey>

/** Where a letter belongs: its thread as a link, or the conversation of two Sessions. */
function Place({ of: { kind, thread, question }, openThread }: {
  readonly of: PeerLetter
  readonly openThread: PeerCardDeps['openThread']
}) {
  const { t } = useUi()
  const Icon: ComponentType<IconProps> = thread === null ? DirectIcon : ThreadsIcon
  return (
    <p className="dsh-session-peers-ext-source">
      <Icon size={13} />
      <span>
        {thread !== null
          ? (
            <Sentence id={kind === 'last_words' ? 'endedWithoutPost' : thread.isOwn ? 'repliedInThread' : 'namesYouInThread'} slot="thread">
              <button
                type="button"
                className="dsh-session-peers-name"
                title={t('openThread', { title: thread.title })}
                onClick={() => { openThread(thread.id) }}
              >{thread.title}</button>
            </Sentence>
          )
          : question !== null
            ? t('endedWithoutAnswer', { question })
            : t(kind === 'question' ? 'directAsks' : 'directMessage')}
      </span>
    </p>
  )
}

/**
 * Bind the card to the Sessions and the threads of this browser tab.
 * @param deps - what a click on a name opens.
 * @returns the component of the `conversation.chat.node` entry.
 */
export function createPeerCard({ links, openThread }: PeerCardDeps) {
  /** A Session has its title of today, and only without one that of the message. */
  function Letter({ of: letter, time }: { readonly of: PeerLetter; readonly time: number | undefined }) {
    const { t } = useUi()
    const { sender, kind, text } = letter
    const title = useSyncExternalStore(links.subscribe, () => links.titleOf(sender.id)) ?? sender.title
    return (
      <section>
        <header>
          <span className="dsh-session-peers-incoming" aria-hidden="true"><IncomingIcon size={20} /></span>
          <div>
            <div className="dsh-session-peers-ext-line">
              <span className="dsh-session-peers-tag" data-tone="open">{t(KIND_TAG[kind])}</span>
              <span className="dsh-session-peers-lead"><span>{t('flowFrom')}</span><AuthorChip who={asAuthor({ id: sender.id, title })} /></span>
            </div>
            <Place of={letter} openThread={openThread} />
          </div>
          {time === undefined ? null : <time dateTime={new Date(time).toISOString()}>{clock(time, Date.now())}</time>}
        </header>
        <CutText t={t} text={text} />
      </section>
    )
  }

  return memo(function PeerCard({ node, t }: PeerCardProps) {
    const { time, letters } = node.data
    const names = [...new Set(letters.map(({ sender }) => titleOf(t, { id: sender.id, title: links.titleOf(sender.id) ?? sender.title })))]
    return (
      <CardProvider t={t} links={links}>
        <article className="dsh-session-peers-ext" data-from="session" aria-label={t('peerLabel', { names: names.join(', '), time: clock(time, Date.now()) })}>
          {/* All letters of a message arrive together, so the first header has the time for all. */}
          {letters.map((letter, at) => <Letter key={at} of={letter} time={at === 0 ? time : undefined} />)}
        </article>
      </CardProvider>
    )
  })
}
