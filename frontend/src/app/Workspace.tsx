import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-react'

import { UserMenu } from '../account/Account'
import type { SignedInSession } from '../account/types'
import { Composer } from '../chat/Composer'
import { ArchivePage, HistoryList } from '../chat/meetings/History'
import { isActive } from '../chat/meeting'
import { MeetingDialog } from '../chat/meetings/MeetingActions'
import { MeetingPage } from '../chat/meetings/MeetingPage'
import { MeetingSubscription } from '../chat/conversation/MeetingSubscription'
import type { Meeting, MeetingAction } from '../chat/types'
import { useList } from '../shared/hooks'
import { Brand, Busy, ThemeSwitch } from '../shared/Ui'

import css from './App.module.scss'

const Admin = lazy(() => import('../admin/Admin'))
const narrow = matchMedia('(max-width: 800px)')
const unsaved = 'Есть несохранённые изменения. Покинуть страницу и потерять их?'

interface WorkspaceProps {
  data: SignedInSession
  logout: () => void
  retention: (days: number) => void
  refresh: () => Promise<void>
}

export function Workspace({ data, logout, retention, refresh }: WorkspaceProps) {
  const [path, setPath] = useState(location.pathname)
  const [mobile, setMobile] = useState(narrow.matches)
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [modified, setModified] = useState(false)
  const [action, setAction] = useState<MeetingAction>()
  const [revision, setRevision] = useState(0)
  const [observed, setObserved] = useState<Meeting>()
  const [draft, setDraft] = useState(0)

  const list = useList<Meeting>('/meetings?archived=false', revision)
  const { setItems } = list

  const main = useRef<HTMLElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const drawerButton = useRef<HTMLButtonElement>(null)
  const previous = useRef('/')

  const archived = path === '/archive' || path.startsWith('/archive/')
  const admin = /^\/admin(?:\/|$)/.test(path) && data.user.role === 'Admin'
  const id = /^\/(?:meetings|archive)\/([a-f0-9-]{36})$/i.exec(path)?.[1]
  const current = observed && observed.id === id ? observed : list.items.find((item) => item.id === id)

  const active = list.items.filter((item) => item.id !== id && isActive(item))
  if (current && isActive(current)) active.unshift(current)

  const newMeeting = !admin && !archived && !id
  const visible = mobile ? drawer : !collapsed

  useEffect(() => {
    if (!modified) return

    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)

    return () => window.removeEventListener('beforeunload', warn)
  }, [modified])

  function go(target: string) {
    if (path !== target) {
      if (modified && !confirm(unsaved)) return
      if (!admin && target.startsWith('/admin')) previous.current = path
      window.history.pushState(null, '', target)
      setPath(target)
      setModified(false)
    }

    setDrawer(false)
    main.current?.scrollTo(0, 0)
  }

  useEffect(() => {
    function back() {
      if (modified && !confirm(unsaved)) {
        window.history.pushState(null, '', path)
        return
      }

      setPath(location.pathname)
      setModified(false)
      setAction(undefined)
      setDrawer(false)
      main.current?.scrollTo(0, 0)
    }
    window.addEventListener('popstate', back)

    return () => window.removeEventListener('popstate', back)
  }, [path, modified])

  useEffect(() => {
    function resize() {
      setMobile(narrow.matches)
      setDrawer(false)
    }
    narrow.addEventListener('change', resize)

    return () => narrow.removeEventListener('change', resize)
  }, [])

  useEffect(() => {
    if (!drawer) return
    drawerButton.current?.focus()

    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open], :popover-open'))
        setDrawer(false)
    }
    window.addEventListener('keydown', dismiss)

    return () => {
      window.removeEventListener('keydown', dismiss)
      menuButton.current?.focus()
    }
  }, [drawer])

  const reload = useCallback(() => {
    setObserved(undefined)
    setRevision((old) => old + 1)
  }, [])

  const track = useCallback(
    (value: Meeting) => {
      setObserved((previous) => (value.id === id ? value : previous))
      setItems((rows) => rows.map((row) => (row.id === value.id ? value : row)))
    },
    [setItems, id],
  )

  function submit(meeting: Meeting, fromDraft: boolean) {
    if (!fromDraft && meeting.id === id) {
      track(meeting)
      return
    }

    if (fromDraft) setDraft((value) => value + 1)
    setRevision((old) => old + 1)
    if (fromDraft && location.pathname !== '/') return
    if (!fromDraft && !location.pathname.endsWith('/' + id)) return
    setObserved(meeting)
    if (meeting.id !== id) go((meeting.archived ? '/archive/' : '/meetings/') + meeting.id)
  }

  function actionDone(meeting?: Meeting) {
    if (action?.meeting.id === id) {
      setObserved(meeting)
      if (!meeting) go(archived ? '/archive' : '/')
      else go((meeting.archived ? '/archive/' : '/meetings/') + meeting.id)
    }

    setAction(undefined)
    setRevision((old) => old + 1)
  }

  return (
    <div className={css.shell}>
      {active.slice(0, 2).map((item) => (
        <MeetingSubscription key={item.id + item.attempt} id={item.id} update={track} gone={reload} />
      ))}
      {mobile && drawer && (
        <button className={css.backdrop} onClick={() => setDrawer(false)} aria-label="Закрыть панель" />
      )}
      <aside className={'sidebar ' + css.sidebar} hidden={!visible} aria-label="Боковая панель">
        <div className={css.head}>
          <Brand />
          <button
            className="icon"
            ref={drawerButton}
            aria-label="Свернуть историю"
            title="Свернуть историю"
            onClick={() => (mobile ? setDrawer(false) : setCollapsed(true))}
          >
            {mobile ? <X /> : <PanelLeftClose />}
          </button>
        </div>
        <button className={'button secondary ' + css.create} onClick={() => go('/')}>
          <Plus />
          Новый чат
        </button>
        <HistoryList
          history={list}
          act={setAction}
          current={id}
          open={(value) => go('/meetings/' + value)}
        />
        <div className={css.user}>
          <UserMenu
            user={data.user}
            changed={retention}
            go={go}
            logout={() => {
              if (!modified || confirm(unsaved)) logout()
            }}
          />
        </div>
      </aside>
      <div className={css.screen} inert={mobile && drawer}>
        <header className={css.bar} data-chat={!!id}>
          {(mobile || collapsed) && (
            <>
              <button
                ref={menuButton}
                className="icon"
                aria-label="Открыть историю"
                title="Открыть историю"
                onClick={() => (mobile ? setDrawer(true) : setCollapsed(false))}
              >
                <PanelLeftOpen />
              </button>
              {!(id && archived) && <Brand />}
            </>
          )}
          {id && archived && (
            <button className="subtle" onClick={() => go('/archive')}>
              <ArrowLeft />В архив
            </button>
          )}
          <ThemeSwitch />
        </header>
        <main ref={main} className={css.page} data-chat={!!id}>
          <div className={css.body} data-centered={newMeeting} data-admin={admin}>
            {!newMeeting && !id && (
              <button
                className={'subtle ' + css.back}
                onClick={() => go(admin ? previous.current : '/')}
              >
                <ArrowLeft />
                {admin ? 'Вернуться к чатам' : 'Новый чат'}
              </button>
            )}
            <div hidden={!newMeeting}>
              <Composer key={draft} session={data} onSubmit={(value) => submit(value, true)} />
            </div>
            {id && (
              <MeetingPage
                key={id}
                id={id}
                session={data}
                act={setAction}
                updated={(value) => submit(value, false)}
                status={current}
                track={track}
              />
            )}
            {archived && !id && (
              <ArchivePage
                act={setAction}
                open={(value) => go('/archive/' + value)}
                revision={revision}
              />
            )}
            {admin && (
              <Suspense fallback={<Busy />}>
                <Admin
                  path={path}
                  go={go}
                  refresh={refresh}
                  modified={modified}
                  setModified={setModified}
                />
              </Suspense>
            )}
          </div>
        </main>
      </div>
      {action && (
        <MeetingDialog
          action={action}
          models={data.models}
          close={() => setAction(undefined)}
          done={actionDone}
        />
      )}
    </div>
  )
}
