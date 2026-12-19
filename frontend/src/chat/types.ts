import type { ReactNode } from 'react'

import type { SignedInSession } from '../account/types'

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

export interface Task {
  action: string
  assignee: string | null
  deadline: string | null
}

export interface Result {
  status: 'meeting'
  title: string
  summary: string
  decisions?: string[] | null
  agreements?: string[] | null
  openQuestions?: string[] | null
  tasks: Task[]
}

export interface Details extends Meeting {
  result: Result | null
  text: string
  attachments: Attachment[]
}

export interface Turn {
  id: string
  question: string
  answer: string | null
  revision: Result | null
  model: string
  createdAt: string
  summaryOnly: boolean
}

export type MeetingAction = { meeting: Meeting; type: 'archive' | 'restore' | 'delete' | 'reprocess' }

export interface MeetingActions {
  act: (action: MeetingAction) => void
  open: (id: string) => void
}

export interface MeetingPageProps {
  id: string
  session: SignedInSession
  act: MeetingActions['act']
  updated: (value: Meeting) => void
  status?: Meeting
  track: (value: Meeting) => void
}

export interface ComposerProps {
  session: SignedInSession
  original?: Details
  onSubmit: (meeting: Meeting) => void
}

export interface ConversationProps {
  meeting: Meeting
  result: Result
  syncing: boolean
  session: SignedInSession
  updated: (meeting: Meeting) => void
  children: ReactNode
}

export interface MeetingMenuProps {
  meeting: Meeting
  act: MeetingActions['act']
  reprocess?: boolean
}

export interface MeetingDialogProps {
  action: MeetingAction
  models: string[]
  close: () => void
  done: (meeting?: Meeting) => void
}

export interface MeetingSubscriptionProps {
  id: string
  update: (meeting: Meeting) => void
  gone: () => void
}
