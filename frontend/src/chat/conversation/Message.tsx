import { ArrowUp } from 'lucide-react'

import { localDate, modelLabel } from '../../shared/format'
import { Brief } from '../brief/Brief'
import { jumpTo } from '../meeting'
import type { Turn } from '../types'

import css from './Conversation.module.scss'

export function Message({ turn, pending }: { turn: Turn; pending: boolean }) {
  return (
    <div className={css.turn}>
      <div className={css.question}>
        <small>Вы · {localDate(turn.createdAt)}</small>
        <p>{turn.question}</p>
      </div>
      {turn.answer ? (
        <div className={css.answer}>
          <small>{modelLabel(turn.model)}</small>
          {turn.summaryOnly && (
            <small>В контексте только итог и недавние сообщения. Вся расшифровка не поместилась.</small>
          )}
          <p>{turn.answer}</p>
          {turn.revision && (
            <>
              <details>
                <summary>Итоги после правки</summary>
                <Brief result={turn.revision} revision />
              </details>
              <button className="textButton" onClick={() => jumpTo('brief')}>
                <ArrowUp />
                Показать актуальные итоги
              </button>
            </>
          )}
        </div>
      ) : (
        !pending && <small>Ответ не получен</small>
      )}
    </div>
  )
}
