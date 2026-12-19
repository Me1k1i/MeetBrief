import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  LoaderCircle,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react'

import { modelLabel } from './format'
import type {
  FieldProps,
  MenuProps,
  ModalProps,
  ModelSelectProps,
  Pagination,
  SearchProps,
} from './types'

import css from './Ui.module.scss'

export function Brand() {
  return (
    <div className={css.brand}>
      <img src="/mark.svg" width={34} height={34} alt="" />
      MeetBrief
    </div>
  )
}

export function ThemeSwitch() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme)

  return (
    <div className={css.appearance} role="group" aria-label="Тема оформления">
      {(
        [
          ['light', 'Светлая', Sun],
          ['dark', 'Тёмная', Moon],
        ] as const
      ).map(([name, label, Icon]) => (
        <button
          key={name}
          title={label}
          aria-label={label}
          aria-pressed={name === theme}
          onClick={() => {
            document.documentElement.dataset.theme = name
            setTheme(name)
            localStorage.setItem('theme', name)
          }}
        >
          <Icon />
        </button>
      ))}
    </div>
  )
}

export function Busy({ children = 'Загрузка…' }: { children?: ReactNode }) {
  return (
    <span className={css.busy} role="status">
      <LoaderCircle className="spin" />
      {children}
    </span>
  )
}

export function ErrorText({ message }: { message?: string | null }) {
  return message ? (
    <div className={css.error} role="alert">
      <AlertCircle />
      {message}
    </div>
  ) : null
}

export function Field({ label, type, ...props }: FieldProps) {
  const [shown, setShown] = useState(false)
  const id = useId()
  const toggle = shown ? 'Скрыть пароль' : 'Показать пароль'

  return (
    <div className={css.field}>
      <label htmlFor={id}>{label}</label>
      <div>
        <input {...props} id={id} type={shown ? 'text' : type} />
        {type === 'password' && (
          <button
            className="icon"
            type="button"
            aria-label={toggle}
            title={toggle}
            onClick={() => setShown(!shown)}
          >
            {shown ? <EyeOff /> : <Eye />}
          </button>
        )}
      </div>
    </div>
  )
}

export function SearchBar({ search, setSearch, label }: SearchProps) {
  return (
    <label className={css.search}>
      <Search />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
    </label>
  )
}

export function PageEnd({ loading, hasMore, error, more }: Pagination) {
  if (loading) return <Busy />

  return (
    <>
      <ErrorText message={error} />
      {(error || hasMore) && (
        <button className="textButton" onClick={more}>
          {error ? 'Повторить' : 'Показать ещё'}
        </button>
      )}
    </>
  )
}

export function Modal({ title, close, children, busy, wide }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    const modal = ref.current!
    modal.showModal()

    return () => modal.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={css.modal}
      aria-labelledby={id}
      data-wide={wide}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
    >
      <div className={css.modalHead}>
        <h2 id={id}>{title}</h2>
        <button className="icon" aria-label="Закрыть" onClick={close} disabled={busy}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export function Menu({ label, trigger, children, className = 'icon', left }: MenuProps) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const menu = panel.current!
    const hide = () => menu.hidePopover()

    const dismissOnScroll = (event: Event) => {
      if (!menu.contains(event.target as Node)) hide()
    }

    const position = () => {
      const rect = anchor.current!.getBoundingClientRect()
      const width = menu.offsetWidth
      const top =
        rect.bottom + menu.offsetHeight + 10 > window.innerHeight && rect.top > window.innerHeight / 2
          ? rect.top - menu.offsetHeight - 6
          : rect.bottom + 6
      menu.style.left =
        Math.max(8, Math.min(left ? rect.left : rect.right - width, window.innerWidth - width - 8)) +
        'px'
      menu.style.top = Math.max(8, Math.min(top, window.innerHeight - menu.offsetHeight - 8)) + 'px'
    }

    const detach = () => {
      window.removeEventListener('resize', hide)
      document.removeEventListener('scroll', dismissOnScroll, true)
    }

    const toggle = () => {
      if (menu.matches(':popover-open')) {
        position()
        window.addEventListener('resize', hide)
        document.addEventListener('scroll', dismissOnScroll, true)
      } else detach()
    }

    const observer = new ResizeObserver(() => {
      if (menu.matches(':popover-open')) position()
    })
    observer.observe(menu)
    menu.addEventListener('toggle', toggle)

    return () => {
      observer.disconnect()
      menu.removeEventListener('toggle', toggle)
      detach()
    }
  }, [left])

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={className}
        aria-label={label}
        title={label}
        popoverTarget={id}
      >
        {trigger}
      </button>
      <div
        ref={panel}
        id={id}
        className={css.menu}
        popover="auto"
        onClick={(event) => {
          if ((event.target as Element).closest('button')) panel.current?.hidePopover()
        }}
      >
        {children}
      </div>
    </>
  )
}

export function ModelSelect({ models, model, change }: ModelSelectProps) {
  if (models.length < 2) return null

  return (
    <Menu
      className="subtle"
      label="Выбрать модель"
      trigger={
        <>
          {modelLabel(model)}
          <ChevronDown />
        </>
      }
      left
    >
      {models.map((option) => (
        <button type="button" key={option} onClick={() => change(option)}>
          {modelLabel(option)}
          {option === model && <Check />}
        </button>
      ))}
    </Menu>
  )
}
