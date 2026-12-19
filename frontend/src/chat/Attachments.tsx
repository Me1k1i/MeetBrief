import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Eye, FileText, X } from 'lucide-react'
import { ApiError, messageOf, request, type Attachment } from '../shared/api'
import { Busy, ErrorText, Modal } from '../shared/Ui'
import css from './Attachments.module.scss'

const chunkSize = 1024 * 1024
const previewSize = 24 * 1024

export function attached(file: File): Attachment {
  return { id: crypto.randomUUID(), file, name: file.name, size: file.size }
}

function fileSize(bytes: number) {
  return bytes < 1024 ? bytes + ' Б' : bytes < chunkSize
    ? Math.ceil(bytes / 1024) + ' КБ' : (bytes / chunkSize).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' МБ'
}

async function slice(item: Attachment, start: number, end: number, signal?: AbortSignal) {
  if (item.file) return item.file.slice(start, end)
  const response = await fetch(item.url!, { headers: { Range: 'bytes=' + start + '-' + (end - 1) }, signal })
  if (response.status === 401) window.dispatchEvent(new Event('sessionexpired'))
  if (response.status !== 206 && !(response.ok && start === 0 && end === item.size)) throw new ApiError('Не удалось открыть файл.', response.status)
  return response.blob()
}

export async function upload(items: Attachment[], text: string, progress: (value: string) => void, signal: AbortSignal) {
  let hasText = Boolean(text.trim())
  progress('Проверяем файлы…')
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
  const total = items.reduce((sum, item) => sum + item.size, 0)
  let loaded = 0
  const uploads = []
  for (const item of items) {
    const id = item.url ? crypto.randomUUID() : item.id
    const parts = Math.ceil(item.size / chunkSize)
    for (let i = 0; i < parts; i++) {
      progress('Загружаем файлы… ' + Math.floor(100 * loaded / total) + '%')
      const start = i * chunkSize
      const part = await slice(item, start, Math.min(start + chunkSize, item.size), signal)
      const sent = Date.now()
      const path = '/uploads/' + id + '/' + i
      try {
        await request(path, 'PUT', part, signal)
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 429 || !reason.retryAfter || reason.retryAfter > 60) throw reason
        progress('Загрузка продолжится через ' + reason.retryAfter + ' с.')
        await new Promise(resolve => setTimeout(resolve, reason.retryAfter * 1000))
        signal.throwIfAborted()
        await request(path, 'PUT', part, signal)
      }
      loaded += part.size
      if (loaded < total && Date.now() - sent < 130) await new Promise(resolve => setTimeout(resolve, 130 - (Date.now() - sent)))
    }
    uploads.push({ id, name: item.name, size: item.size, parts })
  }
  return uploads
}

export function download(data: Blob, name: string) {
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(data)
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}

async function preview(item: Attachment, page: number, signal: AbortSignal) {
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

function Preview({ item, close }: { item: Attachment; close: () => void }) {
  const [page, setPage] = useState(0)
  const [value, setValue] = useState<string>()
  const [error, setError] = useState('')
  const count = Math.ceil(item.size / previewSize)
  useEffect(() => {
    const controller = new AbortController()
    setValue(undefined)
    setError('')
    preview(item, page, controller.signal).then(result => {
      if (!controller.signal.aborted) setValue(result)
    }).catch(err => { if (!controller.signal.aborted) setError(messageOf(err)) })
    return () => controller.abort()
  }, [page, item])
  return <Modal title={item.name} close={close} wide>
    {error ? <ErrorText message={error} /> : value === undefined ? <Busy /> : <pre key={page} className={css.content}>{value}</pre>}
    {count > 1 && <div className="actions">
      <button className="icon" aria-label="Предыдущая часть" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft /></button>
      {page + 1} из {count}
      <button className="icon" aria-label="Следующая часть" disabled={page === count - 1} onClick={() => setPage(page + 1)}><ChevronRight /></button>
    </div>}
  </Modal>
}

export function Attachments({ items, remove }: { items: Attachment[]; remove?: (id: string) => void }) {
  const [selected, setSelected] = useState<Attachment>()
  if (!items.length) return null
  return <div className={css.list}>
    {items.map(item => <div key={item.id} className={css.item}>
      <FileText />
      <button type="button" className={css.file} onClick={() => setSelected(item)} title={item.name}>
        <strong>{item.name}</strong><small>{fileSize(item.size)}</small>
      </button>
      <button type="button" className="icon" title="Просмотреть" aria-label={'Просмотреть ' + item.name} onClick={() => setSelected(item)}><Eye /></button>
      {item.file
        ? <button type="button" className="icon" title="Скачать" aria-label={'Скачать ' + item.name} onClick={() => download(item.file!, item.name)}><Download /></button>
        : <a className="icon" href={item.url} download={item.name} title="Скачать" aria-label={'Скачать ' + item.name}><Download /></a>}
      {remove && <button type="button" className="icon" title="Удалить" aria-label={'Удалить ' + item.name} onClick={() => remove(item.id)}><X /></button>}
    </div>)}
    {selected && <Preview item={selected} close={() => setSelected(undefined)} />}
  </div>
}
