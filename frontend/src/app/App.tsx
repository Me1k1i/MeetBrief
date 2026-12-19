import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'

import { Login } from '../account/Account'
import type { Session } from '../account/types'
import { ApiError, messageOf, request, session } from '../shared/api'
import { Brand, Busy, ErrorText } from '../shared/Ui'
import { Workspace } from './Workspace'

import css from './App.module.scss'

export default function App() {
  const [data, setData] = useState<Session>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const sessionRequest = useRef<AbortController | null>(null)
  const signingOut = useRef(false)
  const signedIn = useRef(false)

  const refresh = useCallback(async () => {
    if (signingOut.current) return
    sessionRequest.current?.abort()
    const controller = new AbortController()
    sessionRequest.current = controller
    setError('')

    try {
      const current = await session(controller.signal)
      if (controller.signal.aborted) return
      signedIn.current = !!current.user
      if (current.user) setNotice('')
      setData(current)
    } catch (reason) {
      if (!controller.signal.aborted) setError(messageOf(reason))
    }
  }, [])

  const reset = useCallback(
    (message: string) => {
      signedIn.current = false
      signingOut.current = false
      window.history.replaceState(null, '', '/')
      setData(undefined)
      setNotice(message)
      void refresh()
    },
    [refresh],
  )

  useEffect(() => {
    void refresh()

    const expired = () => {
      if (signedIn.current && !signingOut.current) reset('Сессия завершена. Войдите снова.')
    }

    const channel = new BroadcastChannel('meetbrief-session')
    channel.onmessage = (event) => {
      if (event.data === 'logout') reset('')
    }
    window.addEventListener('sessionexpired', expired)
    window.addEventListener('focus', refresh)

    return () => {
      sessionRequest.current?.abort()
      channel.close()
      window.removeEventListener('sessionexpired', expired)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh, reset])

  async function logout() {
    if (signingOut.current) return
    signingOut.current = true
    sessionRequest.current?.abort()

    try {
      await request('/logout', 'POST')
    } catch (reason) {
      if (!(reason instanceof ApiError && reason.status === 401)) {
        signingOut.current = false
        setError(messageOf(reason))
        return
      }
    }

    const channel = new BroadcastChannel('meetbrief-session')
    channel.postMessage('logout')
    channel.close()
    reset('')
  }

  if (!data) {
    return (
      <main className={css.start}>
        <Brand />
        {error ? (
          <>
            <ErrorText message={error} />
            <button className="button" onClick={refresh}>
              Повторить
            </button>
          </>
        ) : (
          <Busy />
        )}
      </main>
    )
  }

  if (!data.user || data.user.mustChangePassword) {
    return (
      <Login
        key={data.user?.id ?? 'login'}
        change={!!data.user}
        refresh={refresh}
        logout={logout}
        notice={error || notice}
      />
    )
  }

  return (
    <>
      {error && (
        <div className={css.notification}>
          <ErrorText message={error} />
          <button className="icon" onClick={() => setError('')} aria-label="Закрыть">
            <X />
          </button>
        </div>
      )}
      <Workspace
        key={data.user.id}
        data={{ ...data, user: data.user }}
        logout={logout}
        refresh={refresh}
        retention={(days) => setData({ ...data, user: { ...data.user!, retentionDays: days } })}
      />
    </>
  )
}
