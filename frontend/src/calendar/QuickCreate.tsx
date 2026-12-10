import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSaveEvent, type CalendarEventInput } from '../api/calendar'
import { useBackClose } from '../native/backStack'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'
import { fieldError } from '../lib/errors'
import { placeBeside, type AnchorRect } from './anchor'
import { DEFAULT_REMINDER, quickSummary } from './dates'

const WIDTH = 320
const HEIGHT = 200

interface Props {
  start: Date
  end: Date
  allDay: boolean
  /** 点的那一格（或拖出来的那一段）的位置，小窗贴在它旁边 */
  anchor: AnchorRect
  onClose: () => void
  /** 「更多选项」：带着现在写的标题去完整的表单 */
  onMore: (title: string) => void
}

/** 点空白格子后的快速新建：只填标题，其余用默认值（提醒 15 分钟前、不重复、不邀请人、不是线上会议） */
export function QuickCreate({ start, end, allDay, anchor, onClose, onMore }: Props) {
  const { t, i18n } = useTranslation()
  const save = useSaveEvent()
  const box = useRef<HTMLDivElement>(null)
  useBackClose(true, onClose)
  const [title, setTitle] = useState('')
  const [missing, setMissing] = useState(false)
  const pos = placeBeside(anchor, WIDTH, HEIGHT)

  // 点到小窗外面或按 Esc 就收起（格子上的虚线占位跟着没了）
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const clean = title.trim()
    if (!clean) {
      setMissing(true)
      return
    }
    const input: CalendarEventInput = {
      title: clean,
      start: start.toISOString(),
      end: end.toISOString(),
      allDay,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      recurrence: 'none',
      reminderMinutes: DEFAULT_REMINDER,
      online: false,
      conversationId: null,
      attendeeIds: [],
    }
    save.mutate({ input }, { onSuccess: onClose })
  }

  const titleError = missing ? t('errors.field.required') : fieldError(save.error, 'title', t)
  return (
    <div
      ref={box}
      className="cal-quick"
      role="dialog"
      aria-label={t('calendar.quickTitle')}
      style={{ left: pos.left, top: pos.top, width: WIDTH }}
    >
      <form onSubmit={submit} noValidate>
        <TextField
          label={t('calendar.fieldTitle')}
          value={title}
          autoFocus
          maxLength={200}
          placeholder={t('calendar.addTitle')}
          error={titleError}
          onChange={(e) => {
            setTitle(e.target.value)
            setMissing(false)
          }}
        />
        <p className="cal-quick-time">{quickSummary(start, end, allDay, t, i18n.language)}</p>
        <ErrorNotice error={titleError ? null : save.error} />
        <div className="cal-quick-actions">
          <Button type="button" variant="quiet" onClick={() => onMore(title)}>
            {t('calendar.moreOptions')}
          </Button>
          <Button type="submit" busy={save.isPending}>
            {t('calendar.save')}
          </Button>
        </div>
      </form>
    </div>
  )
}
