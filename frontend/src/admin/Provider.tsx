import { useEffect, useState, type FormEvent } from 'react'
import { KeyRound } from 'lucide-react'

import { messageOf, request } from '../shared/api'
import { Busy, ErrorText, Field } from '../shared/Ui'
import { modelLabel } from '../shared/format'
import type { ProviderInfo, ProviderProps, ProviderSettings } from './types'

import css from './Admin.module.scss'

export default function Provider({ refresh, setModified }: ProviderProps) {
  const [info, setInfo] = useState<ProviderInfo>()
  const [models, setModels] = useState<string[]>([])
  const [preferred, setPreferred] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setError('')
    request<ProviderInfo>('/admin/provider', 'GET', undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setInfo(result)
        setEnabled(result.current.configured)
        setModels(result.current.models)
        setPreferred(result.current.defaultModel)
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(messageOf(reason))
      })

    return () => controller.abort()
  }, [revision])

  const changed =
    !!info &&
    ((info.serverManaged && enabled !== info.current.configured) ||
      key.trim() !== '' ||
      preferred !== info.current.defaultModel ||
      models.join() !== info.current.models.join())

  useEffect(() => setModified(changed), [changed, setModified])

  if (!info)
    return error ? (
      <>
        <ErrorText message={error} />
        <button className="textButton" onClick={() => setRevision((n) => n + 1)}>
          Повторить
        </button>
      </>
    ) : (
      <Busy />
    )

  const { current, supported } = info

  function toggle(model: string) {
    const next = supported.filter((value) =>
      value === model ? !models.includes(value) : models.includes(value),
    )
    setModels(next)
    if (!next.includes(preferred)) setPreferred(next[0] ?? '')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !changed || !models.length) return
    setBusy(true)
    setError('')

    try {
      const updated = await request<ProviderSettings>('/admin/provider', 'PUT', {
        models,
        defaultModel: preferred,
        enabled,
        apiKey: key.trim() || null,
        version: current.version,
      })
      setInfo({ ...info, current: updated })
      setKey('')
      setSaved(true)
      await refresh()
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit} onChange={() => setSaved(false)}>
      <section className={css.editor}>
        <div className={css.controls}>
          <h2>Подключение OpenAI</h2>
          {info.serverManaged ? (
            <label>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />{' '}
              Разрешить обработку
            </label>
          ) : (
            <span className={current.configured ? css.allowed : css.warning}>
              {current.configured ? 'Ключ сохранён' : 'Ключ не задан'}
            </span>
          )}
        </div>
        {!info.serverManaged && (
          <>
            <Field
              label={current.configured ? 'Новый API-ключ' : 'API-ключ'}
              type="password"
              autoComplete="off"
              placeholder="Введите ключ OpenAI"
              spellCheck={false}
              minLength={16}
              maxLength={1024}
              required={!current.configured}
              value={key}
              disabled={busy}
              onChange={(event) => setKey(event.target.value)}
            />
            <small>
              {current.configured ? 'Оставьте поле пустым, чтобы сохранить текущий ключ. ' : ''}
              Проверка доступа происходит при обработке сообщения.
            </small>
          </>
        )}
      </section>
      <section className={css.editor}>
        <h2>Модели для пользователей</h2>
        {supported.map((model) => (
          <label key={model} className={css.model}>
            <input
              type="checkbox"
              checked={models.includes(model)}
              disabled={busy}
              onChange={() => toggle(model)}
            />
            {modelLabel(model)}
          </label>
        ))}
        {!models.length ? (
          <ErrorText message="Оставьте хотя бы одну доступную модель." />
        ) : (
          <label>
            Модель по умолчанию
            <select
              value={preferred}
              disabled={busy}
              onChange={(event) => setPreferred(event.target.value)}
            >
              {models.map((value) => (
                <option key={value} value={value}>
                  {modelLabel(value)}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      <ErrorText message={error} />
      <div className="actions">
        {saved && (
          <span role="status" className={css.allowed}>
            Настройки сохранены
          </span>
        )}
        <button
          className="button"
          disabled={
            !models.length ||
            !changed ||
            busy ||
            (!info.serverManaged && !current.configured && !key.trim())
          }
        >
          {busy ? (
            <Busy />
          ) : (
            <>
              <KeyRound />
              Сохранить настройки
            </>
          )}
        </button>
      </div>
    </form>
  )
}
