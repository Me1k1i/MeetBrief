import { ApiError, request } from '../../shared/api'
import type { Attachment } from '../types'

const chunkSize = 1024 * 1024
export const previewSize = 24 * 1024

export function attached(file: File): Attachment {
  return { id: crypto.randomUUID(), file, name: file.name, size: file.size }
}

export function fileSize(bytes: number) {
  return bytes < 1024
    ? bytes + ' Б'
    : bytes < chunkSize
      ? Math.ceil(bytes / 1024) + ' КБ'
      : (bytes / chunkSize).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' МБ'
}

async function slice(item: Attachment, start: number, end: number, signal?: AbortSignal) {
  if (item.file) return item.file.slice(start, end)

  const response = await fetch(item.url!, {
    headers: { Range: 'bytes=' + start + '-' + (end - 1) },
    signal,
  })
  if (response.status === 401) window.dispatchEvent(new Event('sessionexpired'))
  if (response.status !== 206 && !(response.ok && start === 0 && end === item.size))
    throw new ApiError('Не удалось открыть файл.', response.status)
  return response.blob()
}

export async function upload(
  items: Attachment[],
  text: string,
  progress: (value: string) => void,
  signal: AbortSignal,
) {
  progress('Проверяем файлы…')
  await validate(items, text, signal)

  const total = items.reduce((sum, item) => sum + item.size, 0)
  let loaded = 0
  const uploads = []

  for (const item of items) {
    const id = item.url ? crypto.randomUUID() : item.id
    const parts = Math.ceil(item.size / chunkSize)

    for (let i = 0; i < parts; i++) {
      progress('Загружаем файлы… ' + Math.floor((100 * loaded) / total) + '%')
      const start = i * chunkSize
      const part = await slice(item, start, Math.min(start + chunkSize, item.size), signal)
      const sent = Date.now()
      const path = '/uploads/' + id + '/' + i

      await sendPart(path, part, signal, progress)

      loaded += part.size
      if (loaded < total && Date.now() - sent < 130)
        await new Promise((resolve) => setTimeout(resolve, 130 - (Date.now() - sent)))
    }

    uploads.push({ id, name: item.name, size: item.size, parts })
  }

  return uploads
}

async function sendPart(
  path: string,
  part: Blob,
  signal: AbortSignal,
  progress: (value: string) => void,
) {
  try {
    await request(path, 'PUT', part, signal)
  } catch (reason) {
    if (
      !(reason instanceof ApiError) ||
      reason.status !== 429 ||
      !reason.retryAfter ||
      reason.retryAfter > 60
    )
      throw reason
    progress('Загрузка продолжится через ' + reason.retryAfter + ' с.')
    await new Promise((resolve) => setTimeout(resolve, reason.retryAfter * 1000))
    signal.throwIfAborted()
    await request(path, 'PUT', part, signal)
  }
}

async function validate(items: Attachment[], text: string, signal: AbortSignal) {
  let hasText = Boolean(text.trim())

  for (const item of items) {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    for (let offset = 0; offset < item.size; offset += chunkSize) {
      signal.throwIfAborted()
      const end = Math.min(offset + chunkSize, item.size)
      const part = await slice(item, offset, end, signal)
      const buffer = await part.arrayBuffer()
      try {
        const value = decoder.decode(buffer, { stream: end !== item.size })
        if (value.includes('\0')) throw new Error()
        if (value.trim()) hasText = true
      } catch {
        throw new ApiError('Сохраните файл «' + item.name + '» в текстовом формате UTF-8.', 400)
      }
    }
  }

  if (!hasText) throw new ApiError('Введите текст встречи', 400)
}

export function download(data: Blob, name: string) {
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(data)
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}

export async function preview(item: Attachment, page: number, signal: AbortSignal) {
  const start = page * previewSize
  const end = Math.min(start + previewSize + 3, item.size)
  const data = await slice(item, start, end, signal)
  const bytes = new Uint8Array(await data.arrayBuffer())
  let first = 0
  let last = Math.min(bytes.length, previewSize)
  while ((bytes[first] & 192) === 128) first++
  while ((bytes[last] & 192) === 128) last++
  return new TextDecoder().decode(bytes.subarray(first, last))
}
