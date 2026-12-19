import { useEffect, useState } from 'react'

type Role = 'Admin' | 'User'

export interface User {
  id: string
  login: string
  role: Role
  retentionDays: number
  mustChangePassword: boolean
}

export interface Session {
  configured: boolean
  user: User | null
  models: string[]
  defaultModel: string
  csrf: string
}

export interface Account {
  id: string
  login: string
  role: Role
  blocked: boolean
  createdAt: string
}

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

export interface Meeting {
  id: string
  attempt: string
  activeTurnId: string | null
  title: string
  model: string
  createdAt: string
  expiresAt: string
  firstArchivedAt: string | null
  archived: boolean
  status: 'Pending' | 'Processing' | 'Completed' | 'Failed' | 'OutOfScope'
  progress: number
  error: string | null
}

export interface Attachment {
  id: string
  name: string
  size: number
  file?: File
  url?: string
}

export interface Result {
  status: 'meeting'
  title: string
  summary: string
  decisions?: string[] | null
  agreements?: string[] | null
  openQuestions?: string[] | null
  tasks: { action: string; assignee: string | null; deadline: string | null }[]
}

export interface Details extends Meeting {
  result: Result | null
  text: string
  attachments: Attachment[]
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number, readonly retryAfter = 0) {
    super(message)
    this.status = status
  }
}

export function messageOf(error: unknown) {
  return error instanceof ApiError ? error.message : 'Не удалось связаться с сервером. Проверьте соединение и повторите попытку.'
}

let csrf = ''

export async function request<T = void>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = new Headers()
  if (method !== 'GET') headers.set('X-CSRF', csrf)
  const binary = body instanceof Blob
  if (body !== undefined) headers.set('Content-Type', binary ? 'application/octet-stream' : 'application/json')
  const response = await fetch('/api' + path, { method, headers, body: binary ? body : JSON.stringify(body), signal })
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && path !== '/logout' && !signal?.aborted) window.dispatchEvent(new Event('sessionexpired'))
    const data = await response.json().catch(() => null)
    const wait = response.headers.get('Retry-After')
    const reason = response.status === 429
      ? 'Слишком много запросов. Повторите попытку позже.'
      : response.status === 413 ? 'Файл слишком большой для загрузки.' : 'Запрос не выполнен. Попробуйте ещё раз.'
    const seconds = wait && /^\d+$/.test(wait) ? Number(wait) : 0
    throw new ApiError((data?.message || reason) + (seconds ? ' Повторите через ' + seconds + ' с.' : ''), response.status, seconds)
  }
  return response.status === 204 ? undefined as T : response.json()
}

export async function session(signal: AbortSignal) {
  const data = await request<Session>('/session', 'GET', undefined, signal)
  if (!signal.aborted) csrf = data.csrf
  return data
}

interface Page<T> {
  items: T[]
  hasMore: boolean
}

export function useList<T>(path: string, revision: number | string = 0) {
  const [items, setItems] = useState<T[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const key = path + ':' + revision
  const [current, setCurrent] = useState(key)

  if (current !== key) {
    setCurrent(key)
    setItems([])
    setPage(1)
    setMore(false)
    setError('')
    setLoading(true)
  }

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    request<Page<T>>(path + (path.includes('?') ? '&' : '?') + 'page=' + page, 'GET', undefined, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return
        setItems(old => page === 1 ? data.items : [...old, ...data.items])
        setMore(data.hasMore)
      })
      .catch(err => { if (!controller.signal.aborted) setError(messageOf(err)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [path, page, revision, retry])
  return { items, setItems, error, loading, hasMore, more: () => error ? setRetry(value => value + 1) : setPage(value => value + 1) }
}

export function useSearch() {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timeout = setTimeout(() => setQuery(encodeURIComponent(search.trim())), 300)
    return () => clearTimeout(timeout)
  }, [search])
  return { search, setSearch, query }
}

export function modelLabel(model: string) {
  return model === 'gpt-6-luna' ? 'GPT-6 Luna' : model === 'gpt-6.2-sol' ? 'GPT-6.2 Sol' : model
}

export function localDate(iso: string, time = true) {
  return new Date(iso).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: time ? 'short' : undefined })
}

export function isActive(meeting: Meeting) {
  return meeting.status === 'Pending' || meeting.status === 'Processing'
}
