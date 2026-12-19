import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type UIEvent } from 'react'
import {
  CalendarDays,
  FileText,
  ListChecks,
  MessageCircle,
  RefreshCw,
  SendHorizontal,
  TextQuote,
} from 'lucide-react'

import { messageOf, request } from '../../shared/api'
import { useList } from '../../shared/hooks'
import { Busy, ErrorText, ModelSelect } from '../../shared/Ui'
import { isLegacy } from '../brief/summary'
import { isActive, jumpTo } from '../meeting'
import { Message } from './Message'
import type { ConversationProps, Meeting, Turn } from '../types'
import { UsagePolicy } from '../UsagePolicy'

import css from './Conversation.module.scss'

const actions = [
  ['Сократить', 'Сократи резюме встречи. Сохрани решения, договорённости, открытые вопросы и задачи.'],
  ['Уточнить', 'Уточни по материалам встречи, '],
  [
    'Найти сроки',
    'Какие сроки участники явно согласовали? Укажи, к каким решениям или задачам относится каждый срок.',
  ],
  [
    'Структурировать',
    'Перестрой итог встречи. Дай краткое введение, затем отдельно перечисли решения, договорённости и открытые вопросы. Сохрани задачи, исполнителей и явно согласованные сроки.',
  ],
]

const links = [
  ['brief', 'Резюме', FileText],
  ['tasks', 'Задачи', ListChecks],
  ['source', 'Источник', TextQuote],
  ['discussion', 'Обсуждение', MessageCircle],
] as const

export function Conversation({
  meeting,
  result,
  syncing,
  session,
  updated,
  children,
}: ConversationProps) {
  const path = '/meetings/' + meeting.id
  const active = isActive(meeting)
  const list = useList<Turn>(path + '/turns', meeting.attempt + (active ? 'working' : meeting.status))
  const [selection, select] = useState(meeting.model)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState('brief')

  const operation = useRef({ id: '', payload: '' })
  const bottom = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const navOffset = useRef<number | undefined>(undefined)
  const follow = useRef(false)

  const model = session.models.includes(selection) ? selection : session.defaultModel
  const disabled = active || busy || syncing || list.loading || !!list.error || !session.configured
  const failed = meeting.status === 'Failed' && meeting.activeTurnId
  const editable = !meeting.archived
  const latest = list.items[0]
  const hasDiscussion = editable || list.loading || list.error || list.items.length > 0

  useEffect(() => {
    if (!follow.current || syncing || list.loading) return
    navOffset.current = undefined
    setSelected('discussion')
    bottom.current?.scrollIntoView({ block: 'end' })
    if (!active && (latest?.answer || failed || list.error)) follow.current = false
  }, [active, latest, list.loading, list.error, failed, syncing])

  function navigate(id: string) {
    setSelected(id)
    jumpTo(id)
    if (id === 'discussion' && editable && !list.items.length)
      input.current?.focus({ preventScroll: true })
  }

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    const current = event.target.id
    if (!links.some(([id]) => id === current)) return
    navOffset.current = event.currentTarget.scrollTop
    setSelected(current)
  }

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const element = event.currentTarget
    if (navOffset.current === element.scrollTop) return
    navOffset.current = undefined
    const start = element.getBoundingClientRect().top + 40
    const atEnd =
      element.scrollTop > 0 && element.scrollTop + element.clientHeight >= element.scrollHeight - 2
    const visible = links.filter(([id]) => {
      const node = document.getElementById(id)
      return node && node.getBoundingClientRect().top <= start
    })
    setSelected(atEnd && hasDiscussion ? 'discussion' : (visible.at(-1)?.[0] ?? 'brief'))
  }

  async function send(retry: boolean) {
    if (disabled) return

    const question = text.trim()
    if (!retry && !question) {
      setError('Введите вопрос или опишите, как изменить итог.')
      input.current?.focus()
      return
    }

    const payload = JSON.stringify([retry, model, question, meeting.attempt])
    if (operation.current.payload !== payload) operation.current = { id: crypto.randomUUID(), payload }
    const requestId = operation.current.id
    setBusy(true)
    setError('')

    try {
      const queued = await request<Meeting>(
        path + (retry ? '/retry' : '/turns'),
        'POST',
        retry ? { requestId } : { requestId, model, text: question },
      )
      if (!retry) setText('')
      operation.current = { id: '', payload: '' }
      follow.current = true
      updated(queued)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void send(false)
  }

  function offer(value: string) {
    if (text.trim()) return
    setText(value)
    setError('')
    input.current?.focus()
  }

  return (
    <>
      <nav className={css.nav} aria-label="Разделы встречи">
        {links.map(
          ([id, label, Icon]) =>
            (id !== 'discussion' || hasDiscussion) && (
              <button
                key={id}
                onClick={() => navigate(id)}
                aria-current={selected === id ? 'location' : undefined}
              >
                <Icon />
                {label}
                {id === 'tasks' && <span>{result.tasks.length}</span>}
              </button>
            ),
        )}
      </nav>
      <div className={css.viewport} onFocusCapture={handleFocus} onScroll={handleScroll}>
        {children}
        {hasDiscussion && (
          <section id="discussion" className={css.chat} aria-label="Обсуждение встречи" tabIndex={-1}>
            <h2>
              <MessageCircle />
              Обсуждение
            </h2>
            {list.loading ? (
              <Busy>Загружаем обсуждение…</Busy>
            ) : list.error ? (
              !editable && <DiscussionError retry={list.more} />
            ) : (
              list.hasMore && (
                <button className="textButton" onClick={list.more}>
                  Загрузить предыдущие сообщения
                </button>
              )
            )}
            {!list.loading && !list.error && !list.items.length && !active && (
              <p className="muted">Задайте вопрос о встрече или предложите правку к итогам.</p>
            )}
            {[...list.items].reverse().map((turn) => (
              <Message key={turn.id} turn={turn} pending={active && meeting.activeTurnId === turn.id} />
            ))}
            {active && <Busy>Готовим ответ…</Busy>}
            {failed && (
              <>
                <ErrorText message={meeting.error || 'Не удалось получить ответ.'} />
                {session.models.includes(meeting.model) && (
                  <button className="subtle" disabled={disabled} onClick={() => void send(true)}>
                    <RefreshCw />
                    Повторить запрос
                  </button>
                )}
              </>
            )}
            <div ref={bottom} />
          </section>
        )}
      </div>
      {editable && (
        <footer className={css.dock}>
          {list.error && <DiscussionError retry={list.more} />}
          {!session.configured && (
            <ErrorText message="Обратитесь к администратору для настройки OpenAI." />
          )}
          <ErrorText message={error} />
          {!list.error && session.configured && !text.trim() && (
            <div className={css.suggestions} aria-label="Быстрые действия">
              {actions.map(
                ([name, value]) =>
                  (name !== 'Структурировать' || isLegacy(result)) && (
                    <button key={name} onClick={() => offer(value)} disabled={disabled} title={value}>
                      {name === 'Найти сроки' && <CalendarDays />}
                      {name}
                    </button>
                  ),
              )}
            </div>
          )}
          <form className={css.form} onSubmit={submit}>
            <textarea
              rows={2}
              ref={input}
              maxLength={4000}
              value={text}
              readOnly={busy}
              aria-label="Уточнение по встрече"
              placeholder="Задайте вопрос или попросите изменить итоги…"
              onChange={(event) => {
                setText(event.target.value)
                setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void send(false)
                }
              }}
            />
            <div className={css.actions}>
              <ModelSelect models={session.models} model={model} change={select} />
              <UsagePolicy days={session.user.retentionDays} />
              <button type="submit" className="button" disabled={disabled} aria-label="Отправить">
                {busy || active ? (
                  <Busy>{active ? 'Готовим ответ…' : 'Отправляем…'}</Busy>
                ) : (
                  <>
                    <SendHorizontal />
                    <span>Отправить</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </footer>
      )}
    </>
  )
}

function DiscussionError({ retry }: { retry: () => void }) {
  return (
    <div className={css.historyError}>
      <ErrorText message="Не удалось загрузить обсуждение. Итоги встречи сохранены." />
      <button className="textButton" onClick={retry} type="button">
        <RefreshCw />
        Загрузить переписку повторно
      </button>
    </div>
  )
}
