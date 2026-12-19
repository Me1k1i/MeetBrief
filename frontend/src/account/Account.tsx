import { useState, type FormEvent } from 'react'
import { Archive, ArrowRight, ChevronsUpDown, LogOut, Settings2 } from 'lucide-react'

import { messageOf, request } from '../shared/api'
import { Brand, Busy, ErrorText, Field, Menu, ThemeSwitch } from '../shared/Ui'
import { retentionLabel } from '../shared/format'
import type { LoginProps, UserMenuProps } from './types'

import css from './Account.module.scss'

export function PasswordField({ initial }: { initial?: boolean }) {
  return (
    <div>
      <Field
        type="password"
        autoComplete="new-password"
        name="password"
        minLength={10}
        maxLength={128}
        required
        label={initial ? 'Временный пароль' : 'Новый пароль'}
      />
      <small>От 10 до 128 символов, включая букву и цифру</small>
    </div>
  )
}

export function Login({ change, refresh, logout, notice }: LoginProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const values = new FormData(event.currentTarget)
    const password = values.get('password')
    if (change && password !== values.get('confirm')) {
      setError('Пароли не совпадают')
      return
    }

    setBusy(true)
    setError('')

    try {
      if (change) {
        await request('/password', 'POST', {
          currentPassword: values.get('current'),
          newPassword: password,
        })
      } else {
        await request('/login', 'POST', { login: String(values.get('login')).trim(), password })
      }

      await refresh()
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className={css.auth}>
      <header>
        <Brand />
        <ThemeSwitch />
      </header>
      <div className={css.panel}>
        <div className={css.intro}>
          <svg viewBox="0 0 180 106" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M37 18h61a15 15 0 0 1 15 15v20a15 15 0 0 1-15 15H76L52 85V68H37a15 15 0 0 1-15-15V33a15 15 0 0 1 15-15Z" />
            <path d="M42 35h46M42 48h29" />
            <path
              fill="var(--selected)"
              d="M96 42h49a13 13 0 0 1 13 13v13a13 13 0 0 1-13 13h-5v12l-18-12H96a13 13 0 0 1-13-13V55a13 13 0 0 1 13-13Z"
            />
            <path d="m109 60 8 8 14-14M125 19h12m-6-6v12m17-1 6-7m-126 63h10m-5-5v10" />
          </svg>
          <h1>
            Итоги встреч
            <br />в одном месте
          </h1>
          <p>
            Соберите решения, задачи и сроки из расшифровки. Задайте вопросы о встрече и уточните итоги в
            чате.
          </p>
        </div>
        <form className="stack" onSubmit={submit}>
          <h2>{change ? 'Смените пароль' : 'Вход в MeetBrief'}</h2>
          <p className="muted">
            {change
              ? 'Задайте личный пароль вместо временного.'
              : 'Используйте данные от администратора.'}
          </p>
          {change ? (
            <>
              <Field
                label="Временный пароль"
                name="current"
                type="password"
                autoComplete="current-password"
                required
              />
              <PasswordField />
              <Field
                label="Повторите новый пароль"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
              />
            </>
          ) : (
            <>
              <Field label="Логин" name="login" autoComplete="username" required maxLength={64} />
              <Field
                label="Пароль"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </>
          )}
          <ErrorText message={error || notice} />
          <button className="button" disabled={busy}>
            {busy ? (
              <Busy />
            ) : (
              <>
                {change ? 'Сохранить пароль' : 'Войти'}
                <ArrowRight />
              </>
            )}
          </button>
          {change && (
            <button className="subtle" type="button" onClick={logout}>
              Выйти
            </button>
          )}
        </form>
      </div>
    </main>
  )
}

export function UserMenu({ user, changed, go, logout }: UserMenuProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(days: number) {
    setBusy(true)
    setError('')

    try {
      await request('/retention', 'PUT', { days })
      changed(days)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Menu
      className={css.profile}
      label={'Меню профиля ' + user.login}
      left
      trigger={
        <>
          <span className={css.avatar}>{user.login[0].toLocaleUpperCase()}</span>
          <strong>{user.login}</strong>
          <ChevronsUpDown />
        </>
      }
    >
      <div className={css.settings}>
        <strong>{user.login}</strong>
        <hr />
        <button onClick={() => go('/archive')}>
          <Archive />
          Архив
        </button>
        {user.role === 'Admin' && (
          <button onClick={() => go('/admin')}>
            <Settings2 />
            Администрирование
          </button>
        )}
        <hr />
        <label>
          Хранить новые чаты
          <select
            value={user.retentionDays}
            disabled={busy}
            onChange={(event) => save(Number(event.target.value))}
          >
            {[1, 7, 30, 90].map((days) => (
              <option value={days} key={days}>
                {retentionLabel(days)}
              </option>
            ))}
          </select>
          <small>{busy ? 'Сохраняем…' : 'Только для новых чатов'}</small>
        </label>
        <ErrorText message={error} />
        <hr />
        <button onClick={logout}>
          <LogOut />
          Выйти
        </button>
      </div>
    </Menu>
  )
}
