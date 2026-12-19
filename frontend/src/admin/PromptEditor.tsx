import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, ShieldCheck } from 'lucide-react'

import { ApiError, messageOf, request } from '../shared/api'
import { localDate } from '../shared/format'
import { useList } from '../shared/hooks'
import type { EditorState, Instructions, Prompts, Version } from './types'
import { Busy, ErrorText, Modal, PageEnd } from '../shared/Ui'

import css from './Admin.module.scss'

const fields = {
  analysisInclude: 'Анализ встречи · Что включать',
  analysisExclude: 'Анализ встречи · Что исключать',
  mergeInclude: 'Объединение частей · Что включать',
  mergeExclude: 'Объединение частей · Что исключать',
}
const keys = Object.keys(fields) as (keyof Instructions)[]

function instructions(value: Instructions): Instructions {
  return {
    analysisInclude: value.analysisInclude,
    analysisExclude: value.analysisExclude,
    mergeInclude: value.mergeInclude,
    mergeExclude: value.mergeExclude,
  }
}

export default function PromptEditor({
  history,
  modified,
  setModified,
}: EditorState & { history: boolean }) {
  const [stage, setStage] = useState<'analysis' | 'merge'>('analysis')
  const [data, setData] = useState<Prompts>()
  const [draft, setDraft] = useState<Instructions>()
  const [modal, setModal] = useState<'policy' | 'changes'>()
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [restored, setRestored] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    setError('')
    request<Prompts>('/admin/prompts', 'GET', undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setData(result)
        setDraft((old) => old ?? instructions(result.current))
        setConflict(false)
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(messageOf(reason))
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })

    return () => controller.abort()
  }, [revision])

  const changes = keys.filter((key) => data?.current[key] !== draft?.[key])
  const dirty = Boolean(draft && (changes.length || restored))

  useEffect(() => setModified(dirty), [dirty, setModified])

  const retry = (
    <button className="textButton" onClick={() => setRevision((value) => value + 1)} disabled={busy}>
      {conflict ? 'Загрузить действующую версию и сохранить мои правки' : 'Повторить'}
    </button>
  )

  if (!data || !draft)
    return error ? (
      <>
        <ErrorText message={error} />
        {retry}
      </>
    ) : (
      <Busy />
    )

  const current = data.current
  const include = (stage + 'Include') as keyof Instructions
  const exclude = (stage + 'Exclude') as keyof Instructions
  const valid = Boolean(draft.analysisInclude.trim() && draft.mergeInclude.trim())

  function cancelPublication() {
    if (history) {
      setRestored(false)
      setDraft(instructions(current))
    }

    setModal(undefined)
  }

  function load(value: Instructions) {
    if (modified && !confirm('Заменить неопубликованные изменения?')) return false
    setDraft(instructions(value))
    setError('')
    return true
  }

  async function publish(fields: Instructions) {
    if (busy || !valid || conflict) return
    setBusy(true)
    setError('')

    try {
      const version = await request<Version>('/admin/prompts', 'POST', {
        ...fields,
        baseVersion: current.version,
      })
      setData((previous) => previous && { ...previous, current: version })
      setDraft(instructions(version))
      setRestored(false)
      setModal(undefined)
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        setConflict(true)
        setModal(undefined)
      }

      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      {history ? (
        <Versions
          key={current.version}
          current={current.version}
          restore={(value) => {
            if (load(value)) {
              setRestored(true)
              setModal(conflict ? undefined : 'changes')
            }
          }}
        />
      ) : (
        <>
          <Meta value={current} />
          <div className={css.editor}>
            <div className={css.stages}>
              <button aria-pressed={stage === 'analysis'} onClick={() => setStage('analysis')}>
                Анализ встречи
              </button>
              <button aria-pressed={stage === 'merge'} onClick={() => setStage('merge')}>
                Объединение частей
              </button>
            </div>
            <label>
              Что включать
              <textarea
                value={draft[include]}
                maxLength={8000}
                rows={10}
                required
                onChange={(event) => setDraft({ ...draft, [include]: event.target.value })}
              />
            </label>
            <label>
              Что исключать
              <textarea
                value={draft[exclude]}
                maxLength={8000}
                rows={4}
                onChange={(event) => setDraft({ ...draft, [exclude]: event.target.value })}
              />
            </label>
            {!valid && <ErrorText message="Заполните поле «Что включать» на обоих этапах." />}
            <button className="textButton" onClick={() => setModal('policy')}>
              <ShieldCheck />
              Постоянные правила обработки
            </button>
          </div>
          {modified && <p className={css.warning}>Есть неопубликованные изменения</p>}
          <div className="actions">
            {modified && (
              <button
                className="subtle"
                onClick={() => {
                  if (load(current)) setRestored(false)
                }}
              >
                Сбросить
              </button>
            )}
            <button
              className="button secondary"
              onClick={() => {
                if (load(data.defaults)) setRestored(false)
              }}
            >
              Вернуть исходные
            </button>
            <button
              className="button"
              disabled={!modified || !valid || busy || conflict}
              onClick={() => setModal('changes')}
            >
              Опубликовать
            </button>
          </div>
          {modal === 'policy' && (
            <Modal title="Постоянные правила обработки" close={() => setModal(undefined)} wide>
              <p className={css.policy}>{data.policy}</p>
            </Modal>
          )}
        </>
      )}
      {modal !== 'changes' && <ErrorText message={error} />}
      {conflict && retry}
      {modal === 'changes' && (
        <Modal title="Опубликовать инструкции?" close={cancelPublication} busy={busy} wide>
          <p>Новая версия будет действовать только для новых заданий.</p>
          {changes.map((key) => (
            <div key={key} className={css.readonly}>
              <h3>{fields[key]}</h3>
              <small>Действует сейчас</small>
              <p>{current[key] || 'Нет инструкций'}</p>
              <small>После публикации</small>
              <p className={css.added}>{draft[key] || 'Нет инструкций'}</p>
            </div>
          ))}
          {!changes.length && <p>Содержимое совпадает с действующей версией.</p>}
          <ErrorText message={error} />
          <div className="actions">
            <button className="button secondary" disabled={busy} onClick={cancelPublication}>
              Отмена
            </button>
            <button className="button" disabled={busy} onClick={() => publish(draft)}>
              {busy ? <Busy /> : 'Подтвердить публикацию'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Meta({ value }: { value: Version }) {
  return (
    <span className={css.meta}>
      <strong>Версия {value.version}</strong>
      <span>{value.author}</span>
      <span>{localDate(value.createdAt)}</span>
    </span>
  )
}

function Versions({ current, restore }: { current: number; restore: (value: Version) => void }) {
  const list = useList<Version>('/admin/prompts/history')
  const [opened, setOpened] = useState<Version>()

  return (
    <section className={css.editor} aria-label="История версий">
      {opened ? (
        <>
          <button className="textButton" onClick={() => setOpened(undefined)}>
            <ArrowLeft />К списку версий
          </button>
          <Meta value={opened} />
          {keys.map((key) => (
            <div key={key} className={css.readonly}>
              <h3>{fields[key]}</h3>
              <p>{opened[key] || 'Нет инструкций'}</p>
            </div>
          ))}
          {current !== opened.version && (
            <div className="actions">
              <button className="button" onClick={() => restore(opened)}>
                Восстановить как новую версию
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {list.items.map((item) => (
            <button key={item.version} className={css.version} onClick={() => setOpened(item)}>
              <Meta value={item} />
              {current === item.version && <span className={css.allowed}>Действует</span>}
              <ChevronRight />
            </button>
          ))}
          <PageEnd {...list} />
        </>
      )}
    </section>
  )
}
