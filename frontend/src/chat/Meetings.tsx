import { useEffect, useState } from 'react'
import { Archive, ArchiveRestore, ChevronDown, Ellipsis, History, Info, RotateCw, Trash2 } from 'lucide-react'
import { ApiError, isActive, localDate, messageOf, modelLabel, request, useList, useSearch, type Details, type Meeting, type Session, type User } from '../shared/api'
import { Busy, ErrorText, Menu, Modal, ModelSelect, PageEnd, SearchBar } from '../shared/Ui'
import { Attachments } from './Attachments'
import { Composer } from './Composer'
import { Brief, BriefActions } from './Brief'
import { Conversation, jumpTo } from './Conversation'
import css from './Meetings.module.scss'

export type Action = { meeting: Meeting; type: 'archive' | 'restore' | 'delete' | 'reprocess' }

interface MeetingActions {
  act: (action: Action) => void
  open: (id: string) => void
}

export function MeetingDialog({ action, models, close, done }: {
  action: Action
  models: string[]
  close: () => void
  done: (meeting?: Meeting) => void
}) {
  const { type, meeting } = action
  const [busy, setBusy] = useState(false)
  const [model, setModel] = useState(models.includes(meeting.model) ? meeting.model : models[0])
  const [error, setError] = useState('')
  const [requestId, setKey] = useState(() => crypto.randomUUID())
  const archiveDate = meeting.firstArchivedAt ? meeting.expiresAt : new Date(Date.now() + 365 * 86400000).toISOString()
  const labels = {
    archive: ['Перенести в архив?', 'В архив', 'Чат исчезнет из основной истории. Дата удаления — ' + localDate(archiveDate) + '.'],
    restore: ['Вернуть в историю?', 'Вернуть', 'Дата удаления останется прежней — ' + localDate(meeting.expiresAt) + '.'],
    delete: ['Удалить чат?', 'Удалить', 'Сообщения, текст встречи, итоги и файлы будут удалены безвозвратно. Восстановление невозможно.'],
    reprocess: ['Обработать заново?', 'Обработать заново', 'Текст будет повторно передан OpenAI с действующими инструкциями. Это потратит квоту и заменит предыдущий результат.']
  }[type]

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const path = '/meetings/' + meeting.id
      if (type === 'delete') {
        await request(path, 'DELETE')
        done()
      } else {
        const updated = await request<Meeting>(path + '/' + type, 'POST', type === 'reprocess' ? { requestId, model } : undefined)
        done(updated)
      }
    } catch (reason) {
      setError(messageOf(reason))
      setBusy(false)
    }
  }

  return <Modal title={labels[0]} close={close} busy={busy}>
    <strong>{meeting.title}</strong>
    <p>{labels[2]}</p>
    {type === 'reprocess' && <div>
      <ModelSelect models={models} model={model} change={value => { setModel(value); setKey(crypto.randomUUID()) }} />
    </div>}
    <ErrorText message={error} />
    <div className="actions">
      <button className="button secondary" onClick={close} disabled={busy}>Отмена</button>
      <button className={type === 'delete' ? 'button danger' : 'button'} onClick={submit} disabled={busy}>
        {busy ? <Busy /> : labels[1]}
      </button>
    </div>
  </Modal>
}

function MeetingMenu({ meeting, act, reprocess }: { meeting: Meeting; act: MeetingActions['act']; reprocess?: boolean }) {
  return <Menu label={'Действия с чатом «' + meeting.title + '»'} trigger={<Ellipsis />}>
    {meeting.archived
      ? <button onClick={() => act({ meeting, type: 'restore' })}><ArchiveRestore />Вернуть в историю</button>
      : meeting.status === 'Completed' && <button onClick={() => act({ meeting, type: 'archive' })}><Archive />В архив</button>}
    {reprocess && !meeting.archived && meeting.status === 'Completed' &&
      <button onClick={() => act({ meeting, type: 'reprocess' })}><RotateCw />Обработать заново</button>}
    <button className="danger" onClick={() => act({ meeting, type: 'delete' })}><Trash2 />Удалить</button>
  </Menu>
}

const labels = {
  Pending: 'В очереди',
  Processing: 'Готовим итоги',
  Completed: 'Итоги готовы',
  Failed: 'Ошибка',
  OutOfScope: 'Нет данных о встрече'
}

function Expiry({ expiresAt }: { expiresAt: string }) {
  const diff = new Date(expiresAt).getTime() - Date.now()
  if (diff > 7 * 86400000) return null
  const days = Math.ceil(diff / 86400000)
  const hours = Math.max(1, Math.ceil(diff / 3600000))
  const due = diff < 3600000 ? 'меньше часа' : days <= 1 ? hours + ' ч.' : days + ' дн.'
  return <span className={css.due} title={localDate(expiresAt)}>До удаления {due}</span>
}

function MeetingRow({ meeting, current, open, act }: MeetingActions & { meeting: Meeting; current?: string }) {
  const status = meeting.activeTurnId
    ? (isActive(meeting) ? 'Готовим ответ' : 'Ошибка ответа')
    : labels[meeting.status]
  return <div className={css.row} data-current={current === meeting.id}>
    <button className={css.link} aria-current={current === meeting.id ? 'page' : undefined} onClick={() => open(meeting.id)}>
      <strong title={meeting.title}>{meeting.title}</strong>
      <small>
        <span className={css.status} data-state={meeting.status}>{status}</span>
        {meeting.archived && <span>{localDate(meeting.createdAt, false)}</span>}
        <Expiry expiresAt={meeting.expiresAt} />
      </small>
    </button>
    <MeetingMenu meeting={meeting} act={act} />
  </div>
}

function day(date: string) {
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const name = new Date(date).toDateString()
  if (today.toDateString() === name) return 'Сегодня'
  if (yesterday.toDateString() === name) return 'Вчера'
  return localDate(date, false)
}

export function HistoryList({ history, current, open, act }: MeetingActions & { history: ReturnType<typeof useList<Meeting>>; current?: string }) {
  return <nav className={css.history} aria-label="История чатов">
    <h2><History />История чатов</h2>
    {!history.items.length && !history.loading && !history.error && <p>Здесь появятся ваши чаты</p>}
    {history.items.map((meeting, index) => {
      const date = day(meeting.createdAt)
      return <div key={meeting.id}>
        {(!index || day(history.items[index - 1].createdAt) !== date) && <h3>{date}</h3>}
        <MeetingRow meeting={meeting} current={current} open={open} act={act} />
      </div>
    })}
    <PageEnd {...history} />
  </nav>
}

export function ArchivePage({ act, open, revision }: MeetingActions & { revision: number }) {
  const search = useSearch()
  const list = useList<Meeting>('/meetings?archived=true&q=' + search.query, revision)
  return <div className="stack">
    <h1>Архив чатов</h1>
    <SearchBar {...search} label="Поиск по архиву" />
    {!list.items.length && !list.loading && !list.error && <p className="muted">{search.query ? 'Чаты не найдены' : 'Архив пока пуст'}</p>}
    <div className={css.archive}>
      {list.items.map(meeting => <MeetingRow meeting={meeting} act={act} open={open} key={meeting.id} />)}
    </div>
    <PageEnd {...list} />
  </div>
}

interface DetailsProps {
  id: string
  session: Session & { user: User }
  act: MeetingActions['act']
  updated: (value: Meeting) => void
  status?: Meeting
  track: (value: Meeting) => void
}

export function MeetingPage({ id, session, act, updated, status, track }: DetailsProps) {
  const [details, setDetails] = useState<Details>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const state = status?.status === 'Pending' ? 'Processing' : status?.status
  useEffect(() => {
    if (details && details.attempt === status?.attempt &&
      (details.status === state || (isActive(details) && state === 'Processing')) && !error) return
    const controller = new AbortController()
    setError('')
    request<Details>('/meetings/' + id, 'GET', undefined, controller.signal).then(data => {
      if (controller.signal.aborted) return
      data.attachments = data.attachments.map(item => ({ ...item, url: '/api/meetings/' + id + '/attachments/' + item.id }))
      setDetails(data)
      track(data)
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof ApiError && reason.status === 404 ? 'Чат больше недоступен.' : messageOf(reason))
    })
    return () => controller.abort()
  }, [id, reload, state, status?.attempt, track])

  if (error) return <div className="stack">
    <ErrorText message={error} />
    <button className="textButton" onClick={() => setReload(value => value + 1)}>Повторить</button>
  </div>
  if (!details) return <Busy />
  const current = status ?? details
  const failed = !current.activeTurnId && (current.status === 'Failed' || current.status === 'OutOfScope')
  const working = isActive(current)
  const syncing = details.attempt !== current.attempt ||
    (details.status !== current.status && !(isActive(details) && working))
  const header = <>
    <header>
      <h1>{current.title}</h1>
      <MeetingMenu meeting={current} act={act} reprocess />
    </header>
    <div className={css.meta}>
      <span>{localDate(current.createdAt)}</span><span>{modelLabel(current.model)}</span>
      <span>Удаление {localDate(current.expiresAt)}</span>
      <Expiry expiresAt={current.expiresAt} />
    </div>
  </>
  const source = <details id="source" tabIndex={-1} className={css.source}>
    <summary>Исходный текст<ChevronDown /></summary>
    <Attachments items={details.attachments} />
    {details.text && <p>{details.text}</p>}
  </details>

  if (!failed && details.result && (current.activeTurnId || current.status === 'Completed')) {
    return <article className={css.details}>
      <Conversation meeting={current} session={session} updated={updated} result={details.result} syncing={syncing}>
        {header}
        <aside className={css.caution} role="note">
          <Info /><span>ИИ может ошибаться. <button className="textButton" onClick={() => jumpTo('source')}>Сверить с источником</button></span>
        </aside>
        {syncing && !working ? <Busy>Обновляем итоги…</Busy> : <BriefActions result={details.result} />}
        <Brief result={details.result} />
        {source}
      </Conversation>
    </article>
  }

  return <article className={css.pending}>
    {header}
    {failed && !syncing ? <>
      {current.status === 'OutOfScope'
        ? <p>Добавьте расшифровку или заметки со встречи</p>
        : <ErrorText message={current.error || 'Не удалось обработать встречу. Попробуйте ещё раз.'} />}
      <Composer original={details} session={session} onSubmit={updated} />
    </> : <>
      <section className={css.progress}>
        <Busy>Готовим итоги… {current.progress > 0 && current.progress + '%'}</Busy>
        <progress max={100} value={current.progress || undefined} aria-label="Обработка встречи" />
      </section>
      {source}
    </>}
  </article>
}
