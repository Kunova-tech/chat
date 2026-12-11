import type { Conversation } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { GroupAvatar } from '../ui/GroupAvatar'
import { BookmarkIcon } from '../ui/icons'
import { conversationAvatar, othersIn, type MemberMap } from './names'

/**
 * 私聊和小群的头像（频道用 # 或锁，不走这里）：私聊是对方的头像；
 * 小群有图标显示图标，没有就用其他成员的头像拼一个（ui/GroupAvatar）；「我的笔记」是紫底的书签（像 Telegram 的收藏夹）
 */
export function ConversationAvatar({
  conversation: c,
  members,
  meId,
  title,
  size,
}: {
  conversation: Conversation
  members: MemberMap
  meId: string
  title: string
  size: number
}) {
  if (c.type === 'self') return <NotesAvatar size={size} />
  const others = othersIn(c, meId)
  if (c.type === 'group') {
    const people = others.map((id) => ({
      id,
      name: members.get(id)?.displayName ?? '',
      src: members.get(id)?.avatarUrl ?? null,
    }))
    return <GroupAvatar iconUrl={c.iconUrl} people={people} name={title} seed={c.id} size={size} />
  }
  return <Avatar name={title} seed={others[0] ?? c.id} size={size} src={conversationAvatar(c, members, meId)} />
}

/** 「我的笔记」的头像：紫底白色书签 */
export function NotesAvatar({ size }: { size: number }) {
  const icon = Math.round(size * 0.5)
  return (
    <span className="avatar avatar-notes" aria-hidden="true" style={{ width: size, height: size }}>
      <BookmarkIcon width={icon} height={icon} />
    </span>
  )
}
