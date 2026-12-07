import { useTranslation } from 'react-i18next'
import { useActiveCall } from '../api/calls'
import type { Conversation } from '../api/types'
import { CloseIcon, PhoneIcon, VideoIcon } from '../ui/icons'
import { errorMessage } from '../lib/errors'
import { useCallStore } from './callStore'
import { useStartCall } from './useStartCall'
import '../styles/calls.css'

/**
 * 聊天顶部的通话按钮：私聊、小群是「语音通话」「视频通话」，频道是「开会」。
 * 会话里已经有通话、我又不在里面时换成一个「加入」；我已经在里面就不显示（通话界面里有）。
 * canStart：公告模式的频道里不是负责人就不能开会（和输入框同一条规则），没有「开会」，开着的会照样能「加入」
 * compact：手机头部地方小，「开会」只放图标（名字在 aria-label 里）
 */
export function CallButtons({ conversation: c, canStart = true, compact = false }: {
  conversation: Conversation
  canStart?: boolean
  compact?: boolean
}) {
  const { t } = useTranslation()
  const active = useActiveCall(c.id).data ?? null
  const inThisCall = useCallStore((s) => active !== null && s.current?.joinInfo.callId === active.callId)
  const start = useStartCall()

  let buttons
  if (active) {
    if (inThisCall) return null
    buttons = (
      <button
        type="button"
        className="btn btn-primary call-join-button"
        disabled={start.busy}
        onClick={() => void start.begin(c.id, active.kind === 'video' ? 'video' : 'voice')}
      >
        <PhoneIcon width={16} height={16} />
        {t('calls.join')}
      </button>
    )
  } else if (c.type === 'channel') {
    if (!canStart) return null
    buttons = (
      // 开会默认只开麦克风，进去以后自己开摄像头
      <button
        type="button"
        className={compact ? 'icon-button' : 'btn btn-quiet call-meet-button'}
        title={compact ? t('calls.meeting') : undefined}
        aria-label={compact ? t('calls.meeting') : undefined}
        disabled={start.busy}
        onClick={() => void start.begin(c.id, 'voice')}
      >
        {compact ? <VideoIcon /> : <VideoIcon width={16} height={16} />}
        {!compact && t('calls.meeting')}
      </button>
    )
  } else {
    buttons = (
      <>
        <button
          type="button"
          className="icon-button"
          title={t('calls.voiceCall')}
          aria-label={t('calls.voiceCall')}
          disabled={start.busy}
          onClick={() => void start.begin(c.id, 'voice')}
        >
          <PhoneIcon />
        </button>
        <button
          type="button"
          className="icon-button"
          title={t('calls.videoCall')}
          aria-label={t('calls.videoCall')}
          disabled={start.busy}
          onClick={() => void start.begin(c.id, 'video')}
        >
          <VideoIcon />
        </button>
      </>
    )
  }
  return (
    <>
      {buttons}
      <StartCallNotice notice={start.notice} error={start.error} onClose={start.clear} />
    </>
  )
}

/** 发起不了的原因（不安全的地址、满员、断网）：右上角一张能关掉的提示 */
export function StartCallNotice({ notice, error, onClose }: { notice: string | null; error: unknown; onClose: () => void }) {
  const { t } = useTranslation()
  if (!notice && !error) return null
  return (
    <div className="call-notice" role="alert">
      <span>{notice ?? errorMessage(error, t)}</span>
      <button type="button" className="icon-button icon-button-small" aria-label={t('common.close')} onClick={onClose}>
        <CloseIcon width={14} height={14} />
      </button>
    </div>
  )
}
