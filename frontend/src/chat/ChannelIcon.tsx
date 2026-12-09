import type { ReactNode } from 'react'
import type { Conversation } from '../api/types'
import { HashIcon } from '../ui/icons'
import { Emoji } from './EmojiImg'

/**
 * 频道和话题的图标：上传了图片就是图片，选了表情就是表情，都没有是 #（fallback 可以换成别的，比如私密频道的锁）。
 * 大小由外面的 CSS 定（图片和表情都按 className 的宽高）
 */
export function ChannelIcon({ conversation: c, className, fallback }: {
  conversation: Pick<Conversation, 'topicIcon' | 'iconUrl'>
  className?: string
  fallback?: ReactNode
}) {
  const extra = className ? ` ${className}` : ''
  if (c.iconUrl) return <img src={c.iconUrl} alt="" className={`channel-pic${extra}`} draggable={false} />
  if (c.topicIcon) return <Emoji emoji={c.topicIcon} className={`topic-emoji${extra}`} />
  return fallback ?? <HashIcon className={className} />
}
