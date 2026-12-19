import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { ArrowUpRight, Paperclip, Sparkles } from 'lucide-react'
import { acceptedFiles, transcript } from './transcripts'
import { ApiError, messageOf, request, type Attachment, type Details, type Meeting, type Session, type User } from '../shared/api'
import { Attachments, attached, upload } from './Attachments'
import { Busy, ErrorText, Modal, ModelSelect } from '../shared/Ui'
import css from './Composer.module.scss'

const threshold = 10000

function reachesThreshold(value: string) {
  if (value.length < threshold) return false
  if (value.length >= threshold * 2) return true
  return Array.from(value).length >= threshold
}

function NotesIllustration() {
  return <svg viewBox="0 0 174 108" className={css.art} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <g transform="rotate(-11 72 56)">
      <rect x="36" y="23" width="72" height="71" rx="8" fill="var(--selected)" />
      <path d="M47 36h36M47 44h45M47 52h18" opacity=".55" />
    </g>
    <g transform="rotate(7 90 55)">
      <rect x="59" y="15" width="63" height="79" rx="7" fill="var(--surface)" />
      <path d="M72 30h25" strokeWidth="4" />
      <path d="M72 42h37M72 50h32M72 58h37M72 72h20M72 80h13" opacity=".55" />
    </g>
    <path d="M107 57h24a10 10 0 0 1 10 10v12a10 10 0 0 1-10 10h-8l-12 8v-8h-4a10 10 0 0 1-10-10V67a10 10 0 0 1 10-10Z" fill="currentColor" />
    <path d="m110 73 6 6 12-13" stroke="var(--on-accent)" strokeWidth="3" />
    <path d="M134 18v12m-6-6h12M21 57v9m-4.5-4.5h9M29 33l-7-5m13-1-3-7M145 48l6-5" />
  </svg>
}

function Storage({ days, close }: { days: number; close: () => void }) {
  return <Modal title="Политика использования" close={close}>
    <p>Текст расшифровки, вопросы и контекст текущего чата передаются OpenAI для обработки и сохраняются в истории. Перед отправкой убедитесь, что у вас есть согласие участников.</p>
    <p>ИИ может ошибаться. Сверяйте важные детали с исходным текстом. Каждый новый запрос расходует квоту.</p>
    <p>Новые чаты вместе с итогами и текстом вложений хранятся <strong>{retentionLabel(days)}</strong> с момента создания. Изменить этот срок для следующих чатов можно в меню профиля.</p>
    <p>При первом переносе в архив дата удаления устанавливается через 365 дней. Возврат в историю и повторное архивирование не меняют её.</p>
    <p>Чат можно удалить безвозвратно. При удалении аккаунта администратором оставшиеся расшифровки хранятся в закрытой базе до 30 дней, но не дольше назначенного срока.</p>
    <small>Эти сроки относятся к хранилищу MeetBrief. Сроки резервного копирования и хранения у OpenAI устанавливаются отдельно.</small>
    <div className="actions"><button className="button" onClick={close}>Понятно</button></div>
  </Modal>
}

export function UsagePolicy({ days }: { days: number }) {
  const [open, setOpen] = useState(false)
  return <div className={css.disclosure}>
    <button type="button" onClick={() => setOpen(true)}>Политика использования<ArrowUpRight /></button>
    {open && <Storage days={days} close={() => setOpen(false)} />}
  </div>
}

export function retentionLabel(days: number) {
  return days === 1 ? '1 день' : days + ' дней'
}

interface ComposerProps {
  session: Session & { user: User }
  original?: Details
  onSubmit: (meeting: Meeting) => void
}

export function Composer({ session, original, onSubmit }: ComposerProps) {
  const [text, setText] = useState(original?.text ?? '')
  const [items, setItems] = useState<Attachment[]>(original?.attachments ?? [])
  const [selection, setModel] = useState(original?.model)
  const model = selection && session.models.includes(selection) ? selection : session.defaultModel
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const key = useRef('')
  const pending = useRef<AbortController | null>(null)
  const uploaded = useRef<Awaited<ReturnType<typeof upload>> | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const unchanged = original && items === original.attachments && text === original.text
  const retry = unchanged && original.model === model && original.status === 'Failed'

  function edit() {
    setError('')
    key.current = ''
    uploaded.current = null
  }

  function update(value: string) {
    edit()
    if (reachesThreshold(value)) {
      try {
        const item = attached(new File([value], 'Расшифровка.txt', { type: 'text/plain;charset=utf-8' }))
        setItems(previous => [...previous, item])
        setText('')
        return
      } catch {
        setError('Не удалось создать файл. Текст сохранён в поле.')
      }
    }
    setText(value)
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget
    const pasted = event.clipboardData.getData('text/plain')
    if (!pasted || text.length + pasted.length - (field.selectionEnd - field.selectionStart) < threshold) return
    const value = text.slice(0, field.selectionStart) + pasted + text.slice(field.selectionEnd)
    event.preventDefault()
    update(value)
  }

  async function importFiles(files: File[]) {
    if (!files.length) return
    setBusy('Читаем файлы…')
    edit()
    try {
      const additions: Attachment[] = []
      let value = text
      const decode = new TextDecoder('utf-8', { fatal: true })
      for (const source of files) {
        const file = await transcript(source)
        const content = file.size < threshold * 4 ? decode.decode(await file.arrayBuffer()) : null
        if (content === null || reachesThreshold(content)) {
          additions.push(attached(file))
        } else {
          if (content.includes('\0')) throw new ApiError('Сохраните файл в формате UTF-8.', 400)
          value = value ? value + '\n' + content : content
          if (reachesThreshold(value)) {
            additions.push(attached(new File([value], 'Расшифровка.txt', { type: 'text/plain;charset=utf-8' })))
            value = ''
          }
        }
      }
      if (additions.length) setItems(previous => [...previous, ...additions])
      setText(value)
      requestAnimationFrame(() => area.current?.focus())
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Не удалось прочитать файл. Проверьте кодировку UTF-8 и повторите попытку.')
    } finally {
      setBusy('')
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || pending.current) return
    if (!items.length && !text.trim()) {
      setError('Введите текст встречи')
      area.current?.focus()
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setBusy('Готовим итоги…')
    setError('')
    try {
      key.current ||= crypto.randomUUID()
      const requestId = key.current
      let meeting: Meeting
      if (unchanged) {
        const endpoint = '/meetings/' + original.id + (retry ? '/retry' : '/reprocess')
        meeting = await request<Meeting>(endpoint, 'POST', retry ? { requestId } : { requestId, model }, controller.signal)
      } else {
        const attachments = uploaded.current ?? await upload(items, text, setBusy, controller.signal)
        uploaded.current = attachments
        setBusy('Готовим итоги…')
        meeting = await request<Meeting>('/meetings', 'POST', { requestId, model, text, attachments }, controller.signal)
      }
      if (!controller.signal.aborted) onSubmit(meeting)
    } catch (reason) {
      if (reason instanceof ApiError && [400, 404, 410].includes(reason.status)) uploaded.current = null
      if (!controller.signal.aborted) setError(messageOf(reason))
    } finally {
      pending.current = null
      setBusy('')
    }
  }

  return <div className={css.wrapper}>
    {!original && <div className={css.hero}>
      <NotesIllustration />
      <h1>Новый чат</h1>
      <p>Добавьте расшифровку, чтобы получить итоги встречи и обсудить их в чате.</p>
    </div>}
    <form className={'composer ' + css.form} onSubmit={submit}>
      <fieldset disabled={Boolean(busy)}>
        <label htmlFor={original ? 'existing' : 'draft'}>Текст встречи</label>
        <Attachments items={items} remove={id => { edit(); setItems(items.filter(item => item.id !== id)) }} />
        <textarea id={original ? 'existing' : 'draft'} ref={area} value={text} placeholder="Вставьте текст или загрузите TXT, MD, VTT, SRT или DOCX…"
          onChange={event => update(event.target.value)} onPaste={paste} rows={6}
          aria-invalid={Boolean(error)} aria-describedby={error ? (original ? 'editError' : 'draftError') : undefined} />
        {error && <div id={original ? 'editError' : 'draftError'}><ErrorText message={error} /></div>}
        <div className={css.toolbar}>
          <input ref={input} hidden type="file" accept={acceptedFiles} multiple onChange={event => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            void importFiles(files)
          }} />
          <button type="button" className="subtle" onClick={() => input.current?.click()}><Paperclip />Загрузить файл</button>
          <ModelSelect models={session.models} model={model} change={value => { edit(); setModel(value) }} />
          <button type="submit" className="button" disabled={!session.configured}>
            {busy ? <Busy>{busy}</Busy> : <><Sparkles />{retry ? 'Повторить' : unchanged ? 'Обработать заново' : 'Подвести итоги'}</>}
          </button>
        </div>
      </fieldset>
    </form>
    {!session.configured && <ErrorText message={session.user.role === 'Admin'
      ? 'Добавьте ключ OpenAI в разделе «Администрирование → Ключ и модели».'
      : 'Обработка пока не настроена. Обратитесь к администратору.'} />}
    <UsagePolicy days={session.user.retentionDays} />
  </div>
}
