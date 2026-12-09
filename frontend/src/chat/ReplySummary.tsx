import { useTranslation } from 'react-i18next'
import type { Message } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { time } from './messageFormat'
import { avatarOf, displayName, type MemberMap } from './names'

/**
 * 频道帖子卡片下面一行（2026-12 改版草图）：回复过这条的人的小头像、「3 条回复」、「最后回复 10:20」。
 * 回复平时收在帖子里，点这一行展开 / 收起（MessageList 决定哪些回复收在哪条帖子下面）
 */
export function ReplySummary({ replies, members, open, onToggle }: {
  replies: Message[]
  members: MemberMap
  open: boolean
  onToggle: () => void
}) {
  const { t, i18n } = useTranslation()
  if (replies.length === 0) return null
  const last = replies[replies.length - 1]
  // 小头像：回复的人，去重，最多三个（最近回复的在前）
  const people = [...new Set(replies.map((x) => x.senderId).reverse())].slice(0, 3)
  return (
    <button
      type="button"
      className="reply-summary"
      aria-expanded={open}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      <span className="reply-summary-faces" aria-hidden="true">
        {people.map((id) => (
          <Avatar key={id} name={displayName(members, id, t)} seed={id} size={20} src={avatarOf(members, id)} />
        ))}
      </span>
      <span className="reply-summary-count">{t('chat.replies.count', { count: replies.length })}</span>
      <span className="reply-summary-last">
        {open ? t('chat.replies.hide') : t('chat.replies.last', { time: time(last.createdAt, i18n.language) })}
      </span>
    </button>
  )
}
