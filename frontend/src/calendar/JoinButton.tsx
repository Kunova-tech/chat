import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '../api/calendar'
import { StartCallNotice } from '../calls/CallButtons'
import { useStartCall } from '../calls/useStartCall'
import { VideoIcon } from '../ui/icons'
import { canJoin, canJoinBeforeEnd } from './dates'

/**
 * 线上会议的「加入」：格子和列表里开始前 5 分钟到结束才出现；beforeEnd（详情里）是没结束就出现。和聊天顶部的通话按钮是同一条路（useStartCall）：
 * 会话里已经有通话就加入，没有就发起；频道是会议（不看 kind），聊天默认开视频
 */
export function JoinButton({
  event,
  now,
  compact = false,
  beforeEnd = false,
}: {
  event: CalendarEvent
  now: number
  compact?: boolean
  beforeEnd?: boolean
}) {
  const { t } = useTranslation()
  const start = useStartCall()
  if (!event.conversation || !(beforeEnd ? canJoinBeforeEnd(event, now) : canJoin(event, now))) return null
  const conversation = event.conversation
  return (
    <>
      <button
        type="button"
        className={`btn btn-primary cal-join${compact ? ' is-compact' : ''}`}
        disabled={start.busy}
        onClick={() => void start.begin(conversation.id, conversation.kind === 'channel' ? 'voice' : 'video')}
      >
        <VideoIcon width={14} height={14} />
        {t('calendar.join')}
      </button>
      <StartCallNotice notice={start.notice} error={start.error} onClose={start.clear} />
    </>
  )
}
