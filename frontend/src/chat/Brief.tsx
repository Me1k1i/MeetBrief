import { useEffect, useState } from 'react'
import { CalendarDays, Check, ChevronDown, Copy, Download, FileText, ListChecks, UserRound } from 'lucide-react'
import type { Result } from '../shared/api'
import { ErrorText, Menu } from '../shared/Ui'
import { download } from './Attachments'
import css from './Brief.module.scss'

const groups = [
  ['decisions', 'Решения'],
  ['agreements', 'Договорённости'],
  ['openQuestions', 'Открытые вопросы']
] as const

const noTasks = 'На встрече задачи не обсуждали'

export function isLegacy(result: Result) {
  return groups.every(([field]) => result[field] == null)
}

function paragraphs(result: Result) {
  const lines = result.summary.split(/\r?\n+/).map(line => line.trim()).filter(Boolean)
  if (!isLegacy(result) || typeof Intl.Segmenter !== 'function') return lines
  const splitter = new Intl.Segmenter('ru', { granularity: 'sentence' })
  return lines.flatMap(line => {
    const sentences = Array.from(splitter.segment(line), part => part.segment.trim()).filter(Boolean)
    if (sentences.length < 2) return [line]
    const blocks: string[] = []
    let block = ''
    for (const sentence of sentences) {
      if (block && (sentences.length <= 3 || block.length + sentence.length > 200)) {
        blocks.push(block)
        block = ''
      }
      block = block ? block + ' ' + sentence : sentence
    }
    return [...blocks, block]
  })
}

type Format = 'md' | 'txt'

function exportBrief(result: Result, format: Format) {
  function text(value: string) {
    const clean = value.replace(/\s+/gu, ' ').trim()
    return format === 'md' ? clean.replace(/[\\`*_{}[\]<>#!|~&+\-]/g, symbol => '\\' + symbol).replace(/^(\d+)([.)])/, '$1\\$2') : clean
  }
  const heading = (level: number, title: string) => format === 'md' ? '#'.repeat(level) + ' ' + text(title) : text(title)
  const sections = [heading(1, result.title), heading(2, 'Резюме встречи'), ...paragraphs(result).map(text)]
  for (const [field, title] of groups) {
    const items = result[field]
    if (items?.length) sections.push(heading(3, title), items.map(item => '- ' + text(item)).join('\n'))
  }
  const tasks = result.tasks.map(task => {
    const parts = [text(task.action)]
    if (task.assignee) parts.push('Исполнитель — ' + text(task.assignee))
    if (task.deadline) parts.push('Срок — ' + text(task.deadline))
    return '- ' + parts.join(' · ')
  })
  sections.push(heading(2, 'Задачи'), tasks.length ? tasks.join('\n') : noTasks)
  return sections.join('\n\n') + '\n'
}

export function BriefActions({ result }: { result: Result }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!copied) return
    const timeout = setTimeout(() => setCopied(false), 2400)
    return () => clearTimeout(timeout)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(exportBrief(result, 'md'))
      setCopied(true)
      setError('')
    } catch {
      setError('Не удалось скопировать. Проверьте разрешение на доступ к буферу обмена.')
    }
  }

  function save(format: Format) {
    const type = format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8'
    const title = result.title.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 100)
    download(new Blob([exportBrief(result, format)], { type }), (title || 'MeetBrief') + '.' + format)
  }

  return <div className={css.export}>
    <button className="button secondary" onClick={copy} title="Скопировать в формате Markdown">
      {copied ? <><Check />Скопировано</> : <><Copy />Копировать</>}
    </button>
    <Menu label="Скачать" className="button secondary" trigger={<><Download />Скачать<ChevronDown /></>}>
      <button onClick={() => save('md')}>Markdown (.md)</button>
      <button onClick={() => save('txt')}>Текст (.txt)</button>
    </Menu>
    <ErrorText message={error} />
  </div>
}

export function Brief({ result, revision = false }: { result: Result; revision?: boolean }) {
  return <div className={css.brief} data-revision={revision}>
    {revision && <h3>{result.title}</h3>}
    <section id={revision ? undefined : 'brief'} tabIndex={revision ? undefined : -1}>
      <h2><FileText />Резюме встречи</h2>
      {paragraphs(result).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      {groups.map(([field, title]) => {
        const items = result[field]
        if (!items?.length) return null
        return <div className={css.group} key={field}>
          <h3>{title}</h3>
          <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      })}
    </section>
    <section id={revision ? undefined : 'tasks'} tabIndex={revision ? undefined : -1}>
      <h2><ListChecks />Задачи <small>{result.tasks.length}</small></h2>
      {!result.tasks.length ? <p>{noTasks}</p> :
        <ol>{result.tasks.map((task, index) => <li key={index}>
          <strong>{task.action}</strong>
          {(task.assignee || task.deadline) && <div className={css.facts}>
            {task.assignee && <span className={css.owner} title="Исполнитель"><UserRound />{task.assignee}</span>}
            {task.deadline && <span className={css.deadline} title="Срок"><CalendarDays />{task.deadline}</span>}
          </div>}
        </li>)}</ol>}
    </section>
  </div>
}
