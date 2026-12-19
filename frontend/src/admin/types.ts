import type { Identity } from '../account/types'
import type { ModelOptions } from '../shared/types'

export interface Account extends Identity {
  blocked: boolean
  createdAt: string
}

export type AccountAction =
  { type: 'create' } | { type: 'delete' | 'block' | 'unblock'; account: Account }

export interface Instructions {
  analysisInclude: string
  analysisExclude: string
  mergeInclude: string
  mergeExclude: string
}

export interface Version extends Instructions {
  version: number
  author: string
  createdAt: string
}

export interface Prompts {
  policy: string
  current: Version
  defaults: Instructions
}

export interface ProviderSettings extends ModelOptions {
  version: number
}

export interface ProviderInfo {
  serverManaged: boolean
  supported: string[]
  current: ProviderSettings
}

export interface EditorState {
  modified: boolean
  setModified: (value: boolean) => void
}

export interface AdminProps extends EditorState {
  path: string
  go: (path: string) => void
  refresh: () => Promise<void>
}

export type ProviderProps = Pick<AdminProps, 'refresh' | 'setModified'>

export interface AccountDialogProps {
  action: AccountAction
  close: () => void
  done: () => void
}
