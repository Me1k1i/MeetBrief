import type { ModelOptions } from '../shared/types'

export interface Identity {
  id: string
  login: string
  role: 'Admin' | 'User'
}

export interface User extends Identity {
  retentionDays: number
  mustChangePassword: boolean
}

export interface Session extends ModelOptions {
  user: User | null
  csrf: string
}

export interface SignedInSession extends Session {
  user: User
}

export interface LoginProps {
  change: boolean
  refresh: () => Promise<void>
  logout: () => void
  notice?: string
}

export interface UserMenuProps {
  user: User
  changed: (days: number) => void
  go: (path: string) => void
  logout: () => void
}
