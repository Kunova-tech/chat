import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useMe } from '../api/account'
import { useDeleteEvent, type AttendeeResponse, type CalendarEvent } from '../api/calendar'
import { conversationPath } from '../api/conversations'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { eventChatName } from './chatName'
import { formatTimeRange, recurrenceLabel, reminderLabel } from './dates'
import { JoinButton } from './JoinButton'
import { RespondButtons } from './RespondButtons'
import { useMyConversations } from './useMyConversations'
import { useNow } from './useNow'

const responseKey: Record<AttendeeResponse, string> = {
  pending: 'calendar.response.pending',
  accepted: 'calendar.response.accepted',
  declined: 'calendar.response.declined',
}

/** 事件的详情：时间、谁组织、谁回复了什么、挂在哪个会话、备注、提醒；组织者能编辑和取消，别人回复参加或不参加 */
export function EventDetails({ event, onClose, onEdit }: { event: CalendarEvent; onClose: () => void; onEdit: () => void }) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  const [confirming, setConfirming] = useState(false)
  const remove = useDeleteEvent()
  const me = useMe().data
  const choices = useMyConversations()
  const start = new Date(event.start)
  const when = event.allDay
    ? `${new Intl.DateTimeFormat(i18n.language === 'en' ? 'en' : 'zh-CN', { dateStyle: 'full' }).format(start)} · ${t('calendar.allDay')}`
    : `${new Intl.DateTimeFormat(i18n.language === 'en' ? 'en' : 'zh-CN', { dateStyle: 'full' }).format(start)} ${formatTimeRange(event, i18n.language)}`
  const c = event.conversation
  const conversationName = c ? eventChatName(event, choices, me?.id, t) : null

  return (
    <Dialog
      open
      className="cal-dialog"
      initialFocus="dialog"
      title={event.title}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.close')}
          </Button>
          {event.canEdit ? (
            <>
              <Button variant="danger" onClick={() => setConfirming(true)}>
                {t('calendar.cancelEvent')}
              </Button>
              <Button onClick={onEdit}>{t('calendar.edit')}</Button>
            </>
          ) : (
            <RespondButtons event={event} />
          )}
        </>
      }
    >
      <dl className="cal-facts">
        <div>
          <dt>{t('calendar.when')}</dt>
          <dd>
            {when}
            {event.recurrence !== 'none' && <span className="cal-fact-sub">{recurrenceLabel(event.recurrence, start, t)}</span>}
          </dd>
        </div>
        <div>
          <dt>{t('calendar.organizer')}</dt>
          <dd>{event.organizer.displayName}</dd>
        </div>
        {event.attendees.length > 0 && (
          <div>
            <dt>{t('calendar.attendees')}</dt>
            <dd>
              <ul className="cal-attendees">
                {event.attendees.map((a) => (
                  <li key={a.userId}>
                    <span className="name-clip">{a.displayName}</span>
                    <span className={`cal-response cal-response-${a.response}`}>{t(responseKey[a.response])}</span>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        {c && conversationName && (
          <div>
            <dt>{c.kind === 'channel' ? t('calendar.channel') : t('calendar.chat')}</dt>
            <dd>
              <Link to={conversationPath({ id: c.id, teamId: c.teamId })} onClick={onClose}>
                {conversationName}
              </Link>
              {event.online && <span className="cal-fact-sub">{t('calendar.onlineMeeting')}</span>}
            </dd>
          </div>
        )}
        <div>
          <dt>{t('calendar.reminder.label')}</dt>
          <dd>{reminderLabel(event.reminderMinutes, t)}</dd>
        </div>
        {event.notes && (
          <div>
            <dt>{t('calendar.notes')}</dt>
            <dd className="cal-notes-text">{event.notes}</dd>
          </div>
        )}
      </dl>
      <JoinButton event={event} now={now} beforeEnd />

      <Dialog
        open={confirming}
        title={t('calendar.cancelTitle')}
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
              {t('calendar.cancelEvent')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">
          {event.recurrence !== 'none' ? t('calendar.cancelSeriesBody') : t('calendar.cancelBody')}
        </p>
        <ErrorNotice error={remove.error} />
      </Dialog>
    </Dialog>
  )
}
