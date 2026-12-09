import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useMe } from '../api/account'
import { useDeleteEvent, type AttendeeResponse, type CalendarEvent } from '../api/calendar'
import { conversationPath } from '../api/conversations'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { BellIcon, BellOffIcon, ChatIcon, ClockIcon, CloseIcon, NotesIcon, PencilIcon, RepeatIcon, TrashIcon, UsersIcon } from '../ui/icons'
import { placeBeside, type AnchorRect } from './anchor'
import { eventChatName } from './chatName'
import { formatTimeRange, recurrenceLabel, reminderLabel } from './dates'
import { JoinButton } from './JoinButton'
import { KindIcon, TaskCheck } from './kinds'
import { eventTitle } from './kindText'
import { RespondButtons } from './RespondButtons'
import { useMyConversations } from './useMyConversations'
import { useNow } from './useNow'

const responseKey: Record<AttendeeResponse, string> = {
  pending: 'calendar.response.pending',
  accepted: 'calendar.response.accepted',
  declined: 'calendar.response.declined',
}

const POPOVER_WIDTH = 380

interface Props {
  event: CalendarEvent
  /** 电脑上点事件打开时，被点的那个元素的位置：详情贴着它弹出；不给就居中（深链接、手机整屏） */
  anchor?: AnchorRect | null
  onClose: () => void
  onEdit: () => void
}

/** 事件的详情：右上角编辑、取消（组织者）和关闭；下面是时间、会议、人、提醒、备注，每行前面一个图标；别人回复参加或不参加 */
export function EventDetails({ event, anchor, onClose, onEdit }: Props) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  const [confirming, setConfirming] = useState(false)
  const remove = useDeleteEvent()
  const me = useMe().data
  const choices = useMyConversations()
  const marker = useRef<HTMLSpanElement>(null)
  const start = new Date(event.start)
  const dateText = new Intl.DateTimeFormat(i18n.language === 'en' ? 'en' : 'zh-CN', { dateStyle: 'full' }).format(start)
  const when = event.allDay ? `${dateText} · ${t('calendar.allDay')}` : `${dateText} ${formatTimeRange(event, i18n.language)}`
  const c = event.conversation
  const isEvent = event.kind === 'event'
  const kindName = t(`calendar.kinds.${event.kind}`)
  const removeLabel = isEvent ? t('calendar.cancelEvent') : t('calendar.deleteItem')
  const conversationName = c ? eventChatName(event, choices, me?.id, t) : null

  // 人数：组织者算参加
  const counts = { accepted: 1, declined: 0, pending: 0 }
  for (const a of event.attendees) counts[a.response] += 1
  const total = event.attendees.length + 1

  // 先按点的位置放，弹出来之后量一下实际有多高，再往上挪到不超出屏幕
  const place = anchor ? placeBeside(anchor, POPOVER_WIDTH, 0) : null
  useEffect(() => {
    if (!anchor) return
    const frame = requestAnimationFrame(() => {
      const dialog = marker.current?.closest('dialog')
      if (!dialog) return
      const { top } = placeBeside(anchor, POPOVER_WIDTH, dialog.offsetHeight)
      dialog.style.top = `${top}px`
    })
    return () => cancelAnimationFrame(frame)
  }, [anchor])

  return (
    <Dialog
      open
      className={`cal-dialog${anchor ? ' cal-popover' : ''}`}
      style={place ? { left: place.left, top: place.top, width: POPOVER_WIDTH } : undefined}
      initialFocus="dialog"
      title={eventTitle(event, t)}
      onClose={onClose}
      toolbar={
        <>
          <span ref={marker} />
          {event.canEdit && (
            <>
              <button type="button" className="icon-button" aria-label={t('calendar.edit')} title={t('calendar.edit')} onClick={onEdit}>
                <PencilIcon />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={removeLabel}
                title={removeLabel}
                onClick={() => setConfirming(true)}
              >
                <TrashIcon />
              </button>
            </>
          )}
          <button type="button" className="icon-button" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </>
      }
      actions={event.canEdit ? undefined : <RespondButtons event={event} />}
    >
      <ul className="cal-facts">
        <li>
          <ClockIcon className="cal-fact-icon" />
          <div>
            <span>{when}</span>
            {event.recurrence !== 'none' && (
              <span className="cal-fact-sub">
                <RepeatIcon width={13} height={13} />
                {recurrenceLabel(event.recurrence, start, t)}
              </span>
            )}
          </div>
        </li>
        {event.kind === 'task' && (
          <li>
            <TaskCheck event={event} />
            <div>
              <span>{kindName}</span>
              {event.done && <span className="cal-fact-sub">{t('calendar.taskIsDone')}</span>}
            </div>
          </li>
        )}
        {!isEvent && event.kind !== 'task' && (
          <li>
            <KindIcon kind={event.kind} size={18} className="cal-fact-icon" />
            <div>
              <span>{kindName}</span>
              {event.autoDecline && (
                <span className="cal-fact-sub cal-fact-wrap">
                  {event.declineMessage ? `${t('calendar.autoDecline')} · ${event.declineMessage}` : t('calendar.autoDecline')}
                </span>
              )}
              {event.muteNotifications && (
                <span className="cal-fact-sub">
                  <BellOffIcon width={13} height={13} />
                  {t('calendar.muteNotifications')}
                </span>
              )}
            </div>
          </li>
        )}
        {c && conversationName && (
          <li>
            <ChatIcon className="cal-fact-icon" />
            <div>
              <Link to={conversationPath({ id: c.id, teamId: c.teamId })} onClick={onClose}>
                {conversationName}
              </Link>
              <span className="cal-fact-sub">{c.kind === 'channel' ? t('calendar.channel') : t('calendar.chat')}</span>
              {event.online && <span className="cal-fact-sub">{t('calendar.onlineMeeting')}</span>}
              <JoinButton event={event} now={now} beforeEnd />
            </div>
          </li>
        )}
        {isEvent && (
          <li>
            <UsersIcon className="cal-fact-icon" />
            <div>
              <span>{t('calendar.peopleSummary', { total, ...counts })}</span>
              <ul className="cal-attendees">
                <li>
                  <span className="name-clip">{event.organizer.displayName}</span>
                  <span className="cal-response">{t('calendar.organizer')}</span>
                </li>
                {event.attendees.map((a) => (
                  <li key={a.userId}>
                    <span className="name-clip">{a.displayName}</span>
                    <span className={`cal-response cal-response-${a.response}`}>{t(responseKey[a.response])}</span>
                    {a.comment && <span className="cal-attendee-comment">{t('calendar.autoDeclined', { message: a.comment })}</span>}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        )}
        {event.kind !== 'out_of_office' && event.kind !== 'working_location' && (
          <li>
            <BellIcon className="cal-fact-icon" />
            <div>{reminderLabel(event.reminderMinutes, t)}</div>
          </li>
        )}
        {event.notes && (
          <li>
            <NotesIcon className="cal-fact-icon" />
            <div className="cal-notes-text">{event.notes}</div>
          </li>
        )}
      </ul>

      <Dialog
        open={confirming}
        title={isEvent ? t('calendar.cancelTitle') : t('calendar.deleteTitle', { kind: kindName })}
        onClose={() => {
          setConfirming(false)
          remove.reset()
        }}
        actions={
          <>
            <Button variant="quiet" onClick={() => setConfirming(false)}>
              {t('calendar.keep')}
            </Button>
            <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(event.eventId, { onSuccess: onClose })}>
              {removeLabel}
            </Button>
          </>
        }
      >
        <p className="dialog-text">
          {isEvent
            ? event.recurrence !== 'none'
              ? t('calendar.cancelSeriesBody')
              : t('calendar.cancelBody')
            : event.recurrence !== 'none'
              ? t('calendar.deleteSeriesBody')
              : t('calendar.deleteBody')}
        </p>
        <ErrorNotice error={remove.error} />
      </Dialog>
    </Dialog>
  )
}
