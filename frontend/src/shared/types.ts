import type { InputHTMLAttributes, ReactNode } from 'react'

export interface ModelOptions {
  configured: boolean
  models: string[]
  defaultModel: string
}

export interface Page<T> {
  items: T[]
  hasMore: boolean
}

export interface Pagination {
  loading: boolean
  hasMore: boolean
  error: string
  more: () => void
}

export interface SearchProps {
  search: string
  setSearch: (q: string) => void
  label: string
}

export interface ModelSelectProps {
  models: string[]
  model: string
  change: (value: string) => void
}

export type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string }

export interface ModalProps {
  title: string
  close: () => void
  children: ReactNode
  busy?: boolean
  wide?: boolean
}

export interface MenuProps {
  label: string
  trigger: ReactNode
  children: ReactNode
  className?: string
  left?: boolean
}
