import { useState } from 'react'
import { Archive, ArchiveRestore, Ellipsis, RotateCw, Trash2 } from 'lucide-react'

import { messageOf, request } from '../../shared/api'
import { localDate } from '../../shared/format'
import { Busy, ErrorText, Menu, Modal, ModelSelect } from '../../shared/Ui'
import type { Meeting, MeetingDialogProps, MeetingMenuProps } from '../types'

export function MeetingMenu({ meeting, act, reprocess }: MeetingMenuProps) {
  return (
    <Menu label={'Действия с чатом «' + meeting.title + '»'} trigger={<Ellipsis />}>
      {meeting.archived ? (
        <button onClick={() => act({ meeting, type: 'restore' })}>
          <ArchiveRestore />
          Вернуть в историю
        </button>
      ) : (
        meeting.status === 'Completed' && (
          <button onClick={() => act({ meeting, type: 'archive' })}>
            <Archive />В архив
          </button>
        )
      )}
      {reprocess && !meeting.archived && meeting.status === 'Completed' && (
        <button onClick={() => act({ meeting, type: 'reprocess' })}>
          <RotateCw />
          Обработать заново
        </button>
      )}
      <button className="danger" onClick={() => act({ meeting, type: 'delete' })}>
        <Trash2 />
        Удалить
      </button>
    </Menu>
  )
}

export function MeetingDialog({ action, models, close, done }: MeetingDialogProps) {
  const { type, meeting } = action
  const [busy, setBusy] = useState(false)
  const [model, setModel] = useState(models.includes(meeting.model) ? meeting.model : models[0])
  const [error, setError] = useState('')
  const [requestId, setKey] = useState(() => crypto.randomUUID())
  const archiveDate = meeting.firstArchivedAt
    ? meeting.expiresAt
    : new Date(Date.now() + 365 * 86400000).toISOString()
  const labels = {
    archive: [
      'Перенести в архив?',
      'В архив',
      'Чат исчезнет из основной истории. Дата удаления — ' + localDate(archiveDate) + '.',
    ],
    restore: [
      'Вернуть в историю?',
      'Вернуть',
      'Дата удаления останется прежней — ' + localDate(meeting.expiresAt) + '.',
    ],
    delete: [
      'Удалить чат?',
      'Удалить',
      'Сообщения, текст встречи, итоги и файлы будут удалены безвозвратно. Восстановление невозможно.',
    ],
    reprocess: [
      'Обработать заново?',
      'Обработать заново',
      'Текст будет повторно передан OpenAI с действующими инструкциями. Это потратит квоту и заменит предыдущий результат.',
    ],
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
        const updated = await request<Meeting>(
          path + '/' + type,
          'POST',
          type === 'reprocess' ? { requestId, model } : undefined,
        )
        done(updated)
      }
    } catch (reason) {
      setError(messageOf(reason))
      setBusy(false)
    }
  }

  return (
    <Modal title={labels[0]} close={close} busy={busy}>
      <strong>{meeting.title}</strong>
      <p>{labels[2]}</p>
      {type === 'reprocess' && (
        <div>
          <ModelSelect
            models={models}
            model={model}
            change={(value) => {
              setModel(value)
              setKey(crypto.randomUUID())
            }}
          />
        </div>
      )}
      <ErrorText message={error} />
      <div className="actions">
        <button className="button secondary" onClick={close} disabled={busy}>
          Отмена
        </button>
        <button
          className={type === 'delete' ? 'button danger' : 'button'}
          onClick={submit}
          disabled={busy}
        >
          {busy ? <Busy /> : labels[1]}
        </button>
      </div>
    </Modal>
  )
}
