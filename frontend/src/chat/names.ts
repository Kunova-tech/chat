import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useMembers } from '../api/teams'
import type { Conversation, Member } from '../api/types'

export type MemberMap = Map<string, Member>

export function useMemberMap(teamId: string): MemberMap {
  const members = useMembers(teamId)
  return useMemo(() => new Map((members.data ?? []).map((m) => [m.userId, m])), [members.data])
}

export function displayName(members: MemberMap, userId: string, t: TFunction) {
  return members.get(userId)?.displayName ?? t('chat.formerMember')
}

/** 这个人的头像照片地址；不在成员里（已离开）或没有照片是 null */
export function avatarOf(members: MemberMap, userId: string | undefined): string | null {
  return (userId && members.get(userId)?.avatarUrl) || null
}

/** 除了自己以外的成员 */
export const othersIn = (c: Conversation, meId: string) => c.memberIds.filter((id) => id !== meId)

/** 频道用名字；私聊和小群用其他成员的名字 */
export function conversationTitle(c: Conversation, members: MemberMap, meId: string, t: TFunction) {
  if (c.type === 'channel') return c.name ?? ''
  const others = othersIn(c, meId)
  if (others.length === 0) return t('chat.justYou')
  return others.map((id) => displayName(members, id, t)).join(t('chat.nameSeparator'))
}

/** 会话头像的照片：私聊用对方的照片；小群和频道不用照片（照旧画缩写或图标） */
export function conversationAvatar(c: Conversation, members: MemberMap, meId: string): string | null {
  return c.type === 'dm' ? avatarOf(members, othersIn(c, meId)[0]) : null
}
