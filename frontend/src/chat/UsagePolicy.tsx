import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'

import { retentionLabel } from '../shared/format'
import { Modal } from '../shared/Ui'

import css from './Composer.module.scss'

export function UsagePolicy({ days }: { days: number }) {
  const [open, setOpen] = useState(false)

  return (
    <div className={css.disclosure}>
      <button type="button" onClick={() => setOpen(true)}>
        Политика использования
        <ArrowUpRight />
      </button>
      {open && <Storage days={days} close={() => setOpen(false)} />}
    </div>
  )
}

function Storage({ days, close }: { days: number; close: () => void }) {
  return (
    <Modal title="Политика использования" close={close}>
      <p>
        Текст расшифровки, вопросы и контекст текущего чата передаются OpenAI для обработки и сохраняются
        в истории. Перед отправкой убедитесь, что у вас есть согласие участников.
      </p>
      <p>
        ИИ может ошибаться. Сверяйте важные детали с исходным текстом. Каждый новый запрос расходует
        квоту.
      </p>
      <p>
        Новые чаты вместе с итогами и текстом вложений хранятся <strong>{retentionLabel(days)}</strong> с
        момента создания. Изменить этот срок для следующих чатов можно в меню профиля.
      </p>
      <p>
        При первом переносе в архив дата удаления устанавливается через 365 дней. Возврат в историю и
        повторное архивирование не меняют её.
      </p>
      <p>
        Чат можно удалить безвозвратно. При удалении аккаунта администратором оставшиеся расшифровки
        хранятся в закрытой базе до 30 дней, но не дольше назначенного срока.
      </p>
      <small>
        Эти сроки относятся к хранилищу MeetBrief. Сроки резервного копирования и хранения у OpenAI
        устанавливаются отдельно.
      </small>
      <div className="actions">
        <button className="button" onClick={close}>
          Понятно
        </button>
      </div>
    </Modal>
  )
}
