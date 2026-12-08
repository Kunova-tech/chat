import type { Conversation } from '../api/types'
import { Avatar } from '../ui/Avatar'
import { GroupAvatar } from '../ui/GroupAvatar'
import { conversationAvatar, othersIn, type MemberMap } from './names'

/**
 * 私聊和小群的头像（频道用 # 或锁，不走这里）：私聊是对方的头像；
 * 小群有图标显示图标，没有就用其他成员的头像拼一个（ui/GroupAvatar）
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
