import { useTranslation } from 'react-i18next'
import { useActiveCall } from '../api/calls'
import type { Conversation } from '../api/types'
import { PhoneIcon } from '../ui/icons'
import { useCallStore } from './callStore'
import { StartCallNotice } from './CallButtons'
import { useStartCall } from './useStartCall'
import '../styles/calls.css'

/** 聊天头部下面的一条：会话里有人在通话、我不在里面时显示「通话中 · 2 人 · 加入」，频道是「正在开会 · N 人 · 加入」 */
export function ActiveCallBar({ conversation: c, meId }: { conversation: Conversation; meId: string }) {
  const { t } = useTranslation()
  const active = useActiveCall(c.id).data ?? null
  const inThisCall = useCallStore((s) => active !== null && s.current?.joinInfo.callId === active.callId)
  const start = useStartCall()
  if (!active || inThisCall || active.participantIds.includes(meId)) {
    return <StartCallNotice notice={start.notice} error={start.error} onClose={start.clear} />
  }
  const label = c.type === 'channel' ? t('calls.meetingNow') : t('calls.inCall')
  return (
    <div className="call-bar" role="status">
      <PhoneIcon width={16} height={16} />
      <span className="call-bar-text">
        {label} · {t('calls.people', { count: active.participantIds.length })}
      </span>
      <button
        type="button"
        className="btn btn-primary call-bar-join"
        disabled={start.busy}
        onClick={() => void start.begin(c.id, active.kind === 'video' ? 'video' : 'voice')}
      >
        {t('calls.join')}
      </button>
      <StartCallNotice notice={start.notice} error={start.error} onClose={start.clear} />
    </div>
  )
}
