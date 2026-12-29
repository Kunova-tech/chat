import type { CSSProperties, ReactNode } from 'react'
import { useConversations } from '../api/conversations'
import type { Conversation } from '../api/types'
import { avatarHue, distinctHues, teamInitials } from '../lib/format'
import { ChatIcon, UsersIcon } from '../ui/icons'
import { Emoji } from './EmojiImg'

/**
 * 频道和话题的图标：上传了图片就是图片，选了表情就是表情。都没有的时候（fallback 可以换成别的，比如私密频道的锁）：
 * 频道是一个彩色小方块写着名字的首字（同一个团队里尽量不撞色），工作组是「两个人」，话题是一个气泡
 * （2026-12-29 起不用 #：每行都重复一个，用户觉得难看）。大小由外面的 CSS 定（图片和表情都按 className 的宽高）
 */
export function ChannelIcon({ conversation: c, className, fallback }: {
  conversation: Pick<Conversation, 'topicIcon' | 'iconUrl' | 'workgroup'> & Partial<Pick<Conversation, 'id' | 'teamId' | 'name' | 'parentId'>>
  className?: string
  fallback?: ReactNode
}) {
  const extra = className ? ` ${className}` : ''
  if (c.iconUrl) return <img src={c.iconUrl} alt="" className={`channel-pic${extra}`} draggable={false} />
  if (c.topicIcon) return <Emoji emoji={c.topicIcon} className={`topic-emoji${extra}`} />
  if (fallback) return fallback
  if (c.workgroup) return <UsersIcon className={className} />
  if (c.id && c.teamId && !c.parentId) return <ChannelLetter id={c.id} teamId={c.teamId} name={c.name ?? ''} className={extra} />
  return <ChatIcon className={className} />
}

function ChannelLetter({ id, teamId, name, className }: { id: string; teamId: string; name: string; className: string }) {
  const hue = huesOf(useConversations(teamId).data).get(id) ?? avatarHue(id)
  return (
    <span
      className={`channel-letter${className}`}
      // 首字由样式画出来（::before），不算进频道名的文字里：复制、读屏、按名字找都不会多一个字
      data-letter={[...teamInitials(name)][0]}
      style={{ ['--hue' as string]: hue } as CSSProperties}
      aria-hidden="true"
    />
  )
}

/** 一份团队列表算一次，每个频道共用。话题算在最上面的频道上：我不在、只被拉进里面工作组的频道也有颜色 */
const cache = new WeakMap<Conversation[], Map<string, number>>()
const none = new Map<string, number>()
function huesOf(list: Conversation[] | undefined) {
  if (!list) return none
  let hues = cache.get(list)
  if (!hues) {
    hues = distinctHues(list.map((c) => (c.parentId ? (c.channelId ?? c.parentId) : c.id)))
    cache.set(list, hues)
  }
  return hues
}
