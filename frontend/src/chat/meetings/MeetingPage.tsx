import { useEffect, useState } from 'react'
import { ChevronDown, Info } from 'lucide-react'

import { ApiError, messageOf, request } from '../../shared/api'
import { localDate, modelLabel } from '../../shared/format'
import { Busy, ErrorText } from '../../shared/Ui'
import { Attachments } from '../attachments/Attachments'
import { Brief, BriefActions } from '../brief/Brief'
import { Composer } from '../Composer'
import { Conversation } from '../conversation/Conversation'
import { Expiry } from './History'
import { isActive, jumpTo } from '../meeting'
import { MeetingMenu } from './MeetingActions'
import type { Details, MeetingPageProps } from '../types'

import css from './Meetings.module.scss'

export function MeetingPage({ id, session, act, updated, status, track }: MeetingPageProps) {
  const [details, setDetails] = useState<Details>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const state = status?.status === 'Pending' ? 'Processing' : status?.status

  useEffect(() => {
    if (
      details &&
      details.attempt === status?.attempt &&
      (details.status === state || (isActive(details) && state === 'Processing')) &&
      !error
    )
      return
    const controller = new AbortController()
    setError('')
    request<Details>('/meetings/' + id, 'GET', undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        data.attachments = data.attachments.map((item) => ({
          ...item,
          url: '/api/meetings/' + id + '/attachments/' + item.id,
        }))
        setDetails(data)
        track(data)
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof ApiError && reason.status === 404
              ? 'Чат больше недоступен.'
              : messageOf(reason),
          )
      })

    return () => controller.abort()
  }, [id, reload, state, status?.attempt, track])

  if (error)
    return (
      <div className="stack">
        <ErrorText message={error} />
        <button className="textButton" onClick={() => setReload((value) => value + 1)}>
          Повторить
        </button>
      </div>
    )
  if (!details) return <Busy />

  const current = status ?? details
  const failed =
    !current.activeTurnId && (current.status === 'Failed' || current.status === 'OutOfScope')
  const working = isActive(current)
  const syncing =
    details.attempt !== current.attempt ||
    (details.status !== current.status && !(isActive(details) && working))
  const header = (
    <>
      <header>
        <h1>{current.title}</h1>
        <MeetingMenu meeting={current} act={act} reprocess />
      </header>
      <div className={css.meta}>
        <span>{localDate(current.createdAt)}</span>
        <span>{modelLabel(current.model)}</span>
        <span>Удаление {localDate(current.expiresAt)}</span>
        <Expiry expiresAt={current.expiresAt} />
      </div>
    </>
  )
  const source = (
    <details id="source" tabIndex={-1} className={css.source}>
      <summary>
        Исходный текст
        <ChevronDown />
      </summary>
      <Attachments items={details.attachments} />
      {details.text && <p>{details.text}</p>}
    </details>
  )

  if (!failed && details.result && (current.activeTurnId || current.status === 'Completed')) {
    return (
      <article className={css.details}>
        <Conversation
          meeting={current}
          session={session}
          updated={updated}
          result={details.result}
          syncing={syncing}
        >
          {header}
          <aside className={css.caution} role="note">
            <Info />
            <span>
              ИИ может ошибаться.{' '}
              <button className="textButton" onClick={() => jumpTo('source')}>
                Сверить с источником
              </button>
            </span>
          </aside>
          {syncing && !working ? (
            <Busy>Обновляем итоги…</Busy>
          ) : (
            <BriefActions result={details.result} />
          )}
          <Brief result={details.result} />
          {source}
        </Conversation>
      </article>
    )
  }

  return (
    <article className={css.pending}>
      {header}
      {failed && !syncing ? (
        <>
          {current.status === 'OutOfScope' ? (
            <p>Добавьте расшифровку или заметки со встречи</p>
          ) : (
            <ErrorText message={current.error || 'Не удалось обработать встречу. Попробуйте ещё раз.'} />
          )}
          <Composer original={details} session={session} onSubmit={updated} />
        </>
      ) : (
        <>
          <section className={css.progress}>
            <Busy>Готовим итоги… {current.progress > 0 && current.progress + '%'}</Busy>
            <progress max={100} value={current.progress || undefined} aria-label="Обработка встречи" />
          </section>
          {source}
        </>
      )}
    </article>
  )
}
