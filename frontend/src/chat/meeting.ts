import { localDate } from '../shared/format'
import type { Meeting } from './types'

export function isActive(meeting: Meeting) {
  return meeting.status === 'Pending' || meeting.status === 'Processing'
}

export function dayLabel(date: string) {
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const name = new Date(date).toDateString()
  if (today.toDateString() === name) return 'Сегодня'
  if (yesterday.toDateString() === name) return 'Вчера'
  return localDate(date, false)
}

export function jumpTo(id: string) {
  const section = document.getElementById(id)
  if (section instanceof HTMLDetailsElement) section.open = true
  section?.scrollIntoView({ block: 'start' })
  section?.focus({ preventScroll: true })
}
