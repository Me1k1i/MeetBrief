import { useEffect } from 'react'

import { ApiError, request } from '../../shared/api'
import { isActive } from '../meeting'
import type { Meeting, MeetingSubscriptionProps } from '../types'

export function MeetingSubscription({ id, update, gone }: MeetingSubscriptionProps) {
  useEffect(() => {
    const controller = new AbortController()
    const path = '/meetings/' + id
    let events: EventSource
    let timer: ReturnType<typeof setTimeout>

    async function reconnect() {
      try {
        const meeting = await request<Meeting>(path, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        update(meeting)
        if (isActive(meeting)) connect()
      } catch (reason) {
        if (controller.signal.aborted) return
        if (reason instanceof ApiError && reason.status === 404) gone()
        else timer = setTimeout(reconnect, 8000)
      }
    }

    function connect() {
      events = new EventSource('/api' + path + '/events')
      events.onmessage = (event) => {
        if (controller.signal.aborted) return
        const meeting: Meeting = JSON.parse(event.data)
        if (!isActive(meeting)) events.close()
        update(meeting)
      }
      events.onerror = () => {
        events.close()
        timer = setTimeout(reconnect, 3000)
      }
    }

    connect()

    return () => {
      controller.abort()
      events.close()
      clearTimeout(timer)
    }
  }, [id, update, gone])
  return null
}
