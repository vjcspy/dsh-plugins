/**
 * Files that two or more agents wrote within a day, with the way to ask them about it.
 *
 * @module dsh-session-peers/client/FilesView
 */

import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SharedFileView } from '../types.ts'
import type { Failure } from './api.ts'
import { Avatars } from './Avatar.tsx'
import { ago, asAuthor, Empty, Pending, titleOf, useUi } from './ui.tsx'
import type { Translate } from './ui.tsx'

/**
 * @param t - translator.
 * @param files - shared files, undefined while they are not known.
 * @param query - search text.
 * @returns the files whose path or agents fit the search.
 */
export function matchingFiles(t: Translate, files: readonly SharedFileView[] | undefined, query: string) {
  const wanted = query.trim().toLowerCase()
  return files?.filter(({ path, writers }) => wanted === ''
    || [path, ...writers.map(({ session }) => titleOf(t, session))].some(text => text.toLowerCase().includes(wanted)))
}

/**
 * Render the view.
 * @param props.files - files to list, undefined while they are not known.
 * @param props.failure - why they could not be read.
 * @param props.query - search text, for the empty state.
 * @param props.onAsk - starts a thread about a file.
 * @param props.onRetry - reads again after a failure.
 * @returns the view.
 */
export function FilesView({ files, failure, query, onAsk, onRetry }: {
  readonly files: readonly SharedFileView[] | undefined
  readonly failure: Failure | undefined
  readonly query: string
  readonly onAsk: (file: SharedFileView) => void
  readonly onRetry: () => void
}) {
  const { t, now } = useUi()
  return (
    <>
      <h2>{t('sharedFiles')}</h2>
      <p className="dsh-session-peers-intro">{t('filesIntro')}</p>
      {files === undefined ? <Pending failure={failure} onRetry={onRetry} /> : null}
      {files?.length === 0 ? <Empty text={query.trim() === '' ? t('noFiles') : t('noMatch', { query: query.trim() })} /> : null}
      {files === undefined || files.length === 0
        ? null
        : (
          <table className="dsh-session-peers-files">
            <thead><tr><th>{t('file')}</th><th>{t('agents')}</th><th>{t('lastChange')}</th><th aria-label={t('askThem')} /></tr></thead>
            <tbody>
              {files.map(file => (
                <tr key={file.path}>
                  <td title={file.path}>{file.label}</td>
                  <td><Avatars authors={file.writers.map(({ session }) => asAuthor(session))} size={24} /></td>
                  <td>{ago(t, file.lastChange, now)}</td>
                  <td><Button className="dsh-session-peers-btn" variant="outline" onClick={() => { onAsk(file) }}>{t('askThem')}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      <p className="dsh-session-peers-note">{t('filesNote')}</p>
    </>
  )
}
