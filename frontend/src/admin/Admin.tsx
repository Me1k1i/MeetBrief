import { History, KeyRound, SlidersHorizontal, UsersRound } from 'lucide-react'

import { Accounts } from './Accounts'
import PromptEditor from './PromptEditor'
import Provider from './Provider'
import type { AdminProps } from './types'

import css from './Admin.module.scss'

const pages = [
  ['/admin', 'Пользователи', UsersRound],
  ['/admin/prompts', 'Промпты', SlidersHorizontal],
  ['/admin/history', 'История версий', History],
  ['/admin/models', 'Ключ и модели', KeyRound],
] as const

export default function Admin({ modified, setModified, path, go, refresh }: AdminProps) {
  return (
    <div className={css.admin}>
      <h1>Администрирование</h1>
      <nav className={css.tabs} aria-label="Разделы администрирования">
        {pages.map(([url, label, Icon]) => (
          <button key={url} aria-current={path === url ? 'page' : undefined} onClick={() => go(url)}>
            <Icon />
            {label}
          </button>
        ))}
      </nav>
      {path === '/admin/models' ? (
        <Provider setModified={setModified} refresh={refresh} />
      ) : path === '/admin/prompts' || path === '/admin/history' ? (
        <PromptEditor
          key={path}
          history={path === '/admin/history'}
          modified={modified}
          setModified={setModified}
        />
      ) : (
        <Accounts />
      )}
    </div>
  )
}
