import { History } from 'lucide-react'

import { localDate } from '../../shared/format'
import { useList, useSearch } from '../../shared/hooks'
import { PageEnd, SearchBar } from '../../shared/Ui'
import { dayLabel, isActive } from '../meeting'
import { MeetingMenu } from './MeetingActions'
import type { Meeting, MeetingActions } from '../types'

import css from './Meetings.module.scss'

const labels = {
  Pending: 'В очереди',
  Processing: 'Готовим итоги',
  Completed: 'Итоги готовы',
  Failed: 'Ошибка',
  OutOfScope: 'Нет данных о встрече',
}

export function HistoryList({
  history,
  current,
  open,
  act,
}: MeetingActions & { history: ReturnType<typeof useList<Meeting>>; current?: string }) {
  return (
    <nav className={css.history} aria-label="История чатов">
      <h2>
        <History />
        История чатов
      </h2>
      {!history.items.length && !history.loading && !history.error && <p>Здесь появятся ваши чаты</p>}
      {history.items.map((meeting, index) => {
        const date = dayLabel(meeting.createdAt)
        return (
          <div key={meeting.id}>
            {(!index || dayLabel(history.items[index - 1].createdAt) !== date) && <h3>{date}</h3>}
            <MeetingRow meeting={meeting} current={current} open={open} act={act} />
          </div>
        )
      })}
      <PageEnd {...history} />
    </nav>
  )
}

export function ArchivePage({ act, open, revision }: MeetingActions & { revision: number }) {
  const search = useSearch()
  const list = useList<Meeting>('/meetings?archived=true&q=' + search.query, revision)

  return (
    <div className="stack">
      <h1>Архив чатов</h1>
      <SearchBar {...search} label="Поиск по архиву" />
      {!list.items.length && !list.loading && !list.error && (
        <p className="muted">{search.query ? 'Чаты не найдены' : 'Архив пока пуст'}</p>
      )}
      <div className={css.archive}>
        {list.items.map((meeting) => (
          <MeetingRow meeting={meeting} act={act} open={open} key={meeting.id} />
        ))}
      </div>
      <PageEnd {...list} />
    </div>
  )
}

function MeetingRow({
  meeting,
  current,
  open,
  act,
}: MeetingActions & { meeting: Meeting; current?: string }) {
  const status = meeting.activeTurnId
    ? isActive(meeting)
      ? 'Готовим ответ'
      : 'Ошибка ответа'
    : labels[meeting.status]

  return (
    <div className={css.row} data-current={current === meeting.id}>
      <button
        className={css.link}
        aria-current={current === meeting.id ? 'page' : undefined}
        onClick={() => open(meeting.id)}
      >
        <strong title={meeting.title}>{meeting.title}</strong>
        <small>
          <span className={css.status} data-state={meeting.status}>
            {status}
          </span>
          {meeting.archived && <span>{localDate(meeting.createdAt, false)}</span>}
          <Expiry expiresAt={meeting.expiresAt} />
        </small>
      </button>
      <MeetingMenu meeting={meeting} act={act} />
    </div>
  )
}

export function Expiry({ expiresAt }: { expiresAt: string }) {
  const diff = new Date(expiresAt).getTime() - Date.now()
  if (diff > 7 * 86400000) return null

  const days = Math.ceil(diff / 86400000)
  const hours = Math.max(1, Math.ceil(diff / 3600000))
  const due = diff < 3600000 ? 'меньше часа' : days <= 1 ? hours + ' ч.' : days + ' дн.'

  return (
    <span className={css.due} title={localDate(expiresAt)}>
      До удаления {due}
    </span>
  )
}
