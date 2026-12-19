import { useState, type FormEvent } from 'react'
import { Ban, Ellipsis, LockOpen, Plus, Trash2 } from 'lucide-react'

import { PasswordField } from '../account/Account'
import { messageOf, request } from '../shared/api'
import { localDate } from '../shared/format'
import { useList, useSearch } from '../shared/hooks'
import { Busy, ErrorText, Field, Menu, Modal, PageEnd, SearchBar } from '../shared/Ui'
import type { Account, AccountAction, AccountDialogProps } from './types'

import css from './Admin.module.scss'

export function Accounts() {
  const [action, setAction] = useState<AccountAction>()
  const [revision, setRevision] = useState(0)
  const search = useSearch()
  const list = useList<Account>('/admin/users?q=' + search.query, revision)

  return (
    <div className="stack">
      <div className={css.controls}>
        <SearchBar {...search} label="Поиск по логину" />
        <button className="button" onClick={() => setAction({ type: 'create' })}>
          <Plus />
          Создать пользователя
        </button>
      </div>
      <div className={css.table}>
        <div className={css.columns}>
          <span>Логин</span>
          <span>Роль</span>
          <span>Доступ</span>
          <span>Дата создания</span>
        </div>
        {list.items.map((account) => (
          <div key={account.id} className={css.row}>
            <strong>{account.login}</strong>
            <span>{account.role === 'Admin' ? 'Администратор' : 'Пользователь'}</span>
            <span className={account.blocked ? 'danger' : css.allowed}>
              {account.blocked ? 'Заблокирован' : 'Активен'}
            </span>
            <span>{localDate(account.createdAt, false)}</span>
            {account.role !== 'Admin' && (
              <Menu label={'Действия с пользователем ' + account.login} trigger={<Ellipsis />}>
                {account.blocked ? (
                  <button onClick={() => setAction({ type: 'unblock', account })}>
                    <LockOpen />
                    Разблокировать
                  </button>
                ) : (
                  <button onClick={() => setAction({ type: 'block', account })}>
                    <Ban />
                    Заблокировать
                  </button>
                )}
                <button className="danger" onClick={() => setAction({ type: 'delete', account })}>
                  <Trash2 />
                  Удалить
                </button>
              </Menu>
            )}
          </div>
        ))}
        {!list.items.length && !list.loading && !list.error && (
          <p className="muted">Пользователи не найдены</p>
        )}
      </div>
      <PageEnd {...list} />
      {action && (
        <AccountDialog
          action={action}
          close={() => setAction(undefined)}
          done={() => {
            setAction(undefined)
            setRevision((value) => value + 1)
          }}
        />
      )}
    </div>
  )
}

function AccountDialog({ action, close, done }: AccountDialogProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [login, setLogin] = useState('')
  const { type } = action
  const labels = {
    create: ['Создать пользователя', 'Создать'],
    block: ['Заблокировать пользователя?', 'Заблокировать'],
    unblock: ['Разблокировать пользователя?', 'Разблокировать'],
    delete: ['Удалить пользователя?', 'Удалить'],
  }[type]

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')

    try {
      if (action.type === 'create') {
        await request('/admin/users', 'POST', { login: login.trim(), password: values.get('password') })
      } else {
        const path = '/admin/users/' + action.account.id
        if (type === 'delete') await request(path, 'DELETE', { login })
        else await request(path + '/' + type, 'POST')
      }
      done()
    } catch (reason) {
      setError(messageOf(reason))
      setBusy(false)
    }
  }

  return (
    <Modal title={labels[0]} close={close} busy={busy}>
      <form className="stack" onSubmit={submit}>
        {action.type === 'create' ? (
          <>
            <Field
              label="Логин"
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              maxLength={64}
              required
              autoComplete="off"
            />
            <PasswordField initial />
            <p>При первом входе пользователь должен будет сменить пароль.</p>
          </>
        ) : (
          <>
            <strong>{action.account.login}</strong>
            {type === 'block' && <p>Пользователь потеряет доступ. Все его чаты останутся в истории.</p>}
            {type === 'unblock' && <p>Пользователь сможет снова войти в MeetBrief.</p>}
            {type === 'delete' && (
              <>
                <p>
                  Пользователь потеряет доступ сразу. Его расшифровки останутся в базе данных до 30 дней.
                  В приложении они будут недоступны
                </p>
                <Field
                  label="Для подтверждения введите логин"
                  value={login}
                  onChange={(event) => setLogin(event.target.value)}
                  autoComplete="off"
                  required
                />
              </>
            )}
          </>
        )}
        <ErrorText message={error} />
        <div className="actions">
          <button type="button" className="button secondary" onClick={close} disabled={busy}>
            Отмена
          </button>
          <button
            className={type === 'delete' || type === 'block' ? 'button danger' : 'button'}
            disabled={busy || (action.type === 'delete' && login !== action.account.login)}
          >
            {busy ? <Busy /> : labels[1]}
          </button>
        </div>
      </form>
    </Modal>
  )
}
