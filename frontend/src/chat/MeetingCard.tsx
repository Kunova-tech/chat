import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useCalendarEvent, useRespondToEvent } from '../api/calendar'
import type { MeetingInfo } from '../api/types'
import { CalendarIcon } from '../ui/icons'

/**
 * 会话里的会议卡片（系统消息 meeting_scheduled，2026-12 改版草图）：日历图标、标题、时间和「视频会议」，
 * 右边一个按钮：被邀请还没回复是「加入日历」（接受邀请），接受了是「已加入」，组织者和拒绝了的是「查看」。
 * 点标题去日历里看这个事件。事件删了（查不到）就只显示标题和时间
 */
export function MeetingCard({ meeting }: { meeting: MeetingInfo }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const event = useCalendarEvent(meeting.eventId)
  const respond = useRespondToEvent()
  const response = event.data?.myResponse
  const open = () => navigate(`/calendar?event=${meeting.eventId}&date=${meeting.startsAt.slice(0, 10)}`)
  const when = meetingTime(meeting, i18n.language)
  const gone = event.isError
  return (
    <div className={`meeting-card${gone ? ' is-gone' : ''}`}>
      <span className="meeting-card-icon" aria-hidden="true">
        <CalendarIcon />
      </span>
      <button type="button" className="meeting-card-text" onClick={open} disabled={gone}>
        <span className="meeting-card-title name-clip">{meeting.title || t('calendar.untitled')}</span>
        <span className="meeting-card-meta">
          {when}
          {meeting.online && ` · ${t('chat.meeting.online')}`}
          {gone && ` · ${t('chat.meeting.gone')}`}
        </span>
      </button>
      {!gone && response === 'pending' && (
        <button
          type="button"
          className="btn btn-primary meeting-card-action"
          disabled={respond.isPending}
          onClick={() => respond.mutate({ eventId: meeting.eventId, response: 'accepted' })}
        >
          {t('chat.meeting.join')}
        </button>
      )}
      {!gone && response === 'accepted' && <span className="meeting-card-done">{t('chat.meeting.joined')}</span>}
      {!gone && response !== undefined && response !== 'pending' && response !== 'accepted' && (
        <button type="button" className="btn btn-quiet meeting-card-action" onClick={open}>
          {t('chat.meeting.view')}
        </button>
      )}
    </div>
  )
}

/** 「12月10日 周四 14:00 – 15:00」；全天的只写日期 */
function meetingTime(m: MeetingInfo, lang: string) {
  const start = new Date(m.startsAt)
  const day = start.toLocaleDateString(lang, { month: 'short', day: 'numeric', weekday: 'short' })
  if (m.allDay) return day
  const hm = (d: Date) => d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
  return `${day} ${hm(start)} – ${hm(new Date(m.endsAt))}`
}
