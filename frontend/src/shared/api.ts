import type { Session } from '../account/types'

let csrf = ''

export class ApiError extends Error {
  status: number

  constructor(
    message: string,
    status: number,
    readonly retryAfter = 0,
  ) {
    super(message)
    this.status = status
  }
}

export function messageOf(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : 'Не удалось связаться с сервером. Проверьте соединение и повторите попытку.'
}

export async function request<T = void>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers()
  if (method !== 'GET') headers.set('X-CSRF', csrf)

  const binary = body instanceof Blob
  if (body !== undefined)
    headers.set('Content-Type', binary ? 'application/octet-stream' : 'application/json')

  const response = await fetch('/api' + path, {
    method,
    headers,
    body: binary ? body : JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && path !== '/logout' && !signal?.aborted)
      window.dispatchEvent(new Event('sessionexpired'))

    const data = await response.json().catch(() => null)
    const wait = response.headers.get('Retry-After')
    const seconds = wait && /^\d+$/.test(wait) ? Number(wait) : 0

    throw new ApiError(
      (data?.message || statusMessage(response.status)) +
        (seconds ? ' Повторите через ' + seconds + ' с.' : ''),
      response.status,
      seconds,
    )
  }

  return response.status === 204 ? (undefined as T) : response.json()
}

export async function session(signal: AbortSignal) {
  const data = await request<Session>('/session', 'GET', undefined, signal)
  if (!signal.aborted) csrf = data.csrf
  return data
}

function statusMessage(status: number) {
  if (status === 429) return 'Слишком много запросов. Повторите попытку позже.'
  if (status === 413) return 'Файл слишком большой для загрузки.'

  return 'Запрос не выполнен. Попробуйте ещё раз.'
}
