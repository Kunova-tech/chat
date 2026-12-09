import { useTranslation } from 'react-i18next'
import { useTaskDone, type CalendarEvent, type EventKind } from '../api/calendar'
import { CakeIcon, CalendarIcon, CircleIcon, HeadphonesIcon, MapPinIcon, PlaneIcon, TaskIcon } from '../ui/icons'

// 「+」里的几种：小图标、任务的圆圈（不是组件的在 kindText.ts）

/** 种类的小图标；事件没有 */
export function KindIcon({ kind, done = false, size = 14, className = 'cal-kind-icon' }: { kind: EventKind; done?: boolean; size?: number; className?: string }) {
  const props = { width: size, height: size, className }
  switch (kind) {
    case 'task':
      return done ? <TaskIcon {...props} /> : <CircleIcon {...props} />
    case 'focus':
      return <HeadphonesIcon {...props} />
    case 'birthday':
      return <CakeIcon {...props} />
    case 'out_of_office':
      return <PlaneIcon {...props} />
    case 'working_location':
      return <MapPinIcon {...props} />
    default:
      return null
  }
}

/** 菜单里的图标（事件用日历图标） */
export function MenuIcon({ kind }: { kind: EventKind }) {
  return kind === 'event' ? <CalendarIcon width={18} height={18} /> : <KindIcon kind={kind} done={kind === 'task'} size={18} />
}

/** 任务前面的圆圈：点一下打勾（这一次做完了），再点取消。只有自己的任务，所以总能点 */
export function TaskCheck({ event, size = 18 }: { event: CalendarEvent; size?: number }) {
  const { t } = useTranslation()
  const done = useTaskDone()
  const label = event.done ? t('calendar.taskUndone') : t('calendar.taskDone')
  return (
    <button
      type="button"
      className={`cal-task-check${event.done ? ' is-done' : ''}`}
      aria-pressed={event.done}
      aria-label={`${label} · ${event.title}`}
      title={label}
      onClick={(c) => {
        c.stopPropagation()
        done.mutate({ eventId: event.eventId, occurrenceStart: event.start, done: !event.done })
      }}
    >
      {event.done ? <TaskIcon width={size} height={size} /> : <CircleIcon width={size} height={size} />}
    </button>
  )
}
