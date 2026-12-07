import { useTranslation } from 'react-i18next'
import type { CallInfo, Conversation } from '../api/types'
import { PhoneIcon, VideoIcon } from '../ui/icons'
import { isMissedForMe, recordText } from './callRecord'
import { StartCallNotice } from './CallButtons'
import { useStartCall } from './useStartCall'
import '../styles/calls.css'

// 任务说明里约定 recordText 从这个文件拿；实现放在 callRecord.ts
// eslint-disable-next-line react/only-export-components
export { recordText } from './callRecord'

interface Props {
  call: CallInfo
  conversationId: string
  conversationType: Conversation['type']
  meId: string
}

/** 聊天里的通话记录：图标 + 文字，点一下回拨（私聊、小群同样的类型），会议卡片点了再开一次会 */
export function CallRecordCard({ call, conversationId, conversationType, meId }: Props) {
  const { t } = useTranslation()
  const start = useStartCall()
  const missed = isMissedForMe(call, meId)
  const Icon = call.kind === 'video' ? VideoIcon : PhoneIcon
  return (
    <>
      <button
        type="button"
        className={`call-card${missed ? ' is-missed' : ''}`}
        title={t('calls.callBack')}
        disabled={start.busy}
        onClick={() => void start.begin(conversationId, call.kind === 'video' ? 'video' : 'voice')}
      >
        <span className="call-card-icon" aria-hidden="true">
          <Icon width={16} height={16} />
        </span>
        <span className="call-card-text">{recordText(call, meId, t, conversationType)}</span>
      </button>
      <StartCallNotice notice={start.notice} error={start.error} onClose={start.clear} />
    </>
  )
}
