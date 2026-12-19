import { useEffect, useState } from 'react'

import { messageOf, request } from './api'
import type { Page } from './types'

export function useList<T>(path: string, revision: number | string = 0) {
  const [items, setItems] = useState<T[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const key = path + ':' + revision
  const [current, setCurrent] = useState(key)

  if (current !== key) {
    setCurrent(key)
    setItems([])
    setPage(1)
    setMore(false)
    setError('')
    setLoading(true)
  }

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    request<Page<T>>(
      path + (path.includes('?') ? '&' : '?') + 'page=' + page,
      'GET',
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return
        setItems((old) => (page === 1 ? data.items : [...old, ...data.items]))
        setMore(data.hasMore)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(messageOf(err))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [path, page, revision, retry])

  return {
    items,
    setItems,
    error,
    loading,
    hasMore,
    more: () => (error ? setRetry((value) => value + 1) : setPage((value) => value + 1)),
  }
}

export function useSearch() {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')

  useEffect(() => {
    const timeout = setTimeout(() => setQuery(encodeURIComponent(search.trim())), 300)

    return () => clearTimeout(timeout)
  }, [search])

  return { search, setSearch, query }
}
