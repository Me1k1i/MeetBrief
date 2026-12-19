import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Eye, FileText, X } from 'lucide-react'

import { messageOf } from '../../shared/api'
import { Busy, ErrorText, Modal } from '../../shared/Ui'
import type { Attachment } from '../types'
import { download, fileSize, preview, previewSize } from './files'

import css from './Attachments.module.scss'

export function Attachments({ items, remove }: { items: Attachment[]; remove?: (id: string) => void }) {
  const [selected, setSelected] = useState<Attachment>()
  if (!items.length) return null

  return (
    <div className={css.list}>
      {items.map((item) => (
        <div key={item.id} className={css.item}>
          <FileText />
          <button type="button" className={css.file} onClick={() => setSelected(item)} title={item.name}>
            <strong>{item.name}</strong>
            <small>{fileSize(item.size)}</small>
          </button>
          <button
            type="button"
            className="icon"
            title="Просмотреть"
            aria-label={'Просмотреть ' + item.name}
            onClick={() => setSelected(item)}
          >
            <Eye />
          </button>
          {item.file ? (
            <button
              type="button"
              className="icon"
              title="Скачать"
              aria-label={'Скачать ' + item.name}
              onClick={() => download(item.file!, item.name)}
            >
              <Download />
            </button>
          ) : (
            <a
              className="icon"
              href={item.url}
              download={item.name}
              title="Скачать"
              aria-label={'Скачать ' + item.name}
            >
              <Download />
            </a>
          )}
          {remove && (
            <button
              type="button"
              className="icon"
              title="Удалить"
              aria-label={'Удалить ' + item.name}
              onClick={() => remove(item.id)}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {selected && <Preview item={selected} close={() => setSelected(undefined)} />}
    </div>
  )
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
    preview(item, page, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setValue(result)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(messageOf(err))
      })

    return () => controller.abort()
  }, [page, item])

  return (
    <Modal title={item.name} close={close} wide>
      {error ? (
        <ErrorText message={error} />
      ) : value === undefined ? (
        <Busy />
      ) : (
        <pre key={page} className={css.content}>
          {value}
        </pre>
      )}
      {count > 1 && (
        <div className="actions">
          <button
            className="icon"
            aria-label="Предыдущая часть"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft />
          </button>
          {page + 1} из {count}
          <button
            className="icon"
            aria-label="Следующая часть"
            disabled={page === count - 1}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </Modal>
  )
}
