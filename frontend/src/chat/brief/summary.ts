import type { Result } from '../types'

export const groups = [
  ['decisions', 'Решения'],
  ['agreements', 'Договорённости'],
  ['openQuestions', 'Открытые вопросы'],
] as const

export const noTasks = 'На встрече задачи не обсуждали'

export function isLegacy(result: Result) {
  return groups.every(([field]) => result[field] == null)
}

export function paragraphs(result: Result) {
  const lines = result.summary
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!isLegacy(result) || typeof Intl.Segmenter !== 'function') return lines

  const splitter = new Intl.Segmenter('ru', { granularity: 'sentence' })
  return lines.flatMap((line) => {
    const sentences = Array.from(splitter.segment(line), (part) => part.segment.trim()).filter(Boolean)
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

export type Format = 'md' | 'txt'

export function exportBrief(result: Result, format: Format) {
  function text(value: string) {
    const clean = value.replace(/\s+/gu, ' ').trim()
    return format === 'md'
      ? clean
          .replace(/[\\`*_{}[\]<>#!|~&+\-]/g, (symbol) => '\\' + symbol)
          .replace(/^(\d+)([.)])/, '$1\\$2')
      : clean
  }

  const heading = (level: number, title: string) =>
    format === 'md' ? '#'.repeat(level) + ' ' + text(title) : text(title)
  const sections = [
    heading(1, result.title),
    heading(2, 'Резюме встречи'),
    ...paragraphs(result).map(text),
  ]
  for (const [field, title] of groups) {
    const items = result[field]
    if (items?.length)
      sections.push(heading(3, title), items.map((item) => '- ' + text(item)).join('\n'))
  }

  const tasks = result.tasks.map((task) => {
    const parts = [text(task.action)]
    if (task.assignee) parts.push('Исполнитель — ' + text(task.assignee))
    if (task.deadline) parts.push('Срок — ' + text(task.deadline))
    return '- ' + parts.join(' · ')
  })
  sections.push(heading(2, 'Задачи'), tasks.length ? tasks.join('\n') : noTasks)
  return sections.join('\n\n') + '\n'
}
