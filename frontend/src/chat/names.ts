import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useMe } from '../api/account'
import { api } from '../api/client'
import { useChatMemberIds } from '../api/conversations'
import { usePeople } from '../api/users'
import type { Conversation, Department, Member } from '../api/types'

/** 显示一个人要用的：名字、头像，还有是不是还在职（只有聊天里查得到；团队成员列表不带，当作在职） */
export interface PersonInfo {
  displayName: string
  avatarUrl: string | null
  active?: boolean
  /** 部门（库里的英文名），消息上名字旁边的小标签用；不知道是 undefined */
  department?: Department | null
}

/** loaded：usePeopleMap 给的才有，false 是名单还在加载（这时查不到的人不一定是离开了）。自己 new 的 Map 没有，当作已加载 */
export type MemberMap = Map<string, PersonInfo> & { loaded?: boolean }

/**
 * 某个地方的人：teamId 有值时是团队成员（频道里用），null 时是我所有聊天里的人加上我自己（私聊和小群里用）。
 * 聊天的人按 id 去服务器查，所有聊天共用一份缓存；停用了的人也查得到（active = false）
 */
export function usePeopleMap(teamId: string | null): MemberMap {
  const me = useMe().data
  const members = useQuery({
    queryKey: ['teams', teamId, 'members'],
    queryFn: () => api<Member[]>(`/api/teams/${teamId}/members`),
    enabled: teamId !== null,
  })
  // 只订阅「聊天里有哪些人」：聊天列表的新消息、未读、排序变了，用它的每一行不跟着重画
  const chatMembers = useChatMemberIds()
  const ids = teamId === null && me ? [me.id, ...chatMembers] : []
  const people = usePeople(ids)

  return useMemo(() => {
    const map: MemberMap = new Map()
    if (teamId !== null) {
      for (const m of members.data ?? []) map.set(m.userId, { displayName: m.displayName, avatarUrl: m.avatarUrl, department: m.department })
      map.loaded = members.data !== undefined || members.isError
      return map
    }
    map.loaded = ids.length === 0 || people.data !== undefined || people.isError
    if (me) map.set(me.id, { displayName: me.displayName, avatarUrl: me.avatarUrl, active: true })
    for (const p of people.data ?? []) map.set(p.id, { displayName: p.displayName, avatarUrl: p.avatarUrl, active: p.active, department: p.department })
    return map
  }, [teamId, members.data, members.isError, people.data, people.isError, ids.length, me])
}

export function displayName(members: MemberMap, userId: string, t: TFunction) {
  return members.get(userId)?.displayName ?? t('chat.formerMember')
}

/** 这个人的头像照片地址；查不到（已离开）或没有照片是 null */
export function avatarOf(members: MemberMap, userId: string | undefined): string | null {
  return (userId && members.get(userId)?.avatarUrl) || null
}

/** 频道下面的话题带上频道名「AIOS › 需求讨论」，子话题三段都写「Report › Marketing › 周报」；频道就是自己的名字 */
export const channelPathName = (c: Pick<Conversation, 'name' | 'parentId' | 'parentName' | 'channelId' | 'channelName'>) =>
  [c.parentId && c.channelId !== c.parentId ? c.channelName : null, c.parentName, c.name].filter(Boolean).join(' › ')

/** 除了自己以外的成员 */
export const othersIn = (c: Conversation, meId: string) => c.memberIds.filter((id) => id !== meId)

/** 1 对 1 私聊的对方已经停用：不能再发消息 */
export function partnerInactive(c: Conversation, members: MemberMap, meId: string) {
  if (c.type !== 'dm') return false
  const other = othersIn(c, meId)[0]
  return other !== undefined && members.get(other)?.active === false
}

/** 频道用名字；小群有名字用名字；私聊和没起名的小群用其他成员的名字 */
export function conversationTitle(c: Conversation, members: MemberMap, meId: string, t: TFunction) {
  // 频道下面的话题带上频道名「AIOS › 需求讨论」：转发、搜索、标签页标题里都知道是哪个频道的分支
  if (c.type === 'channel') return channelPathName(c)
  if (c.type === 'group' && c.name) return c.name
  if (c.type === 'self') return t('chats.notes')
  const others = othersIn(c, meId)
  if (others.length === 0) return t('chat.justYou')
  return others.map((id) => displayName(members, id, t)).join(t('chat.nameSeparator'))
}

/** 会话头像的照片：私聊用对方的照片；小群、频道和「我的笔记」不用照片（照旧画缩写或图标） */
export function conversationAvatar(c: Conversation, members: MemberMap, meId: string): string | null {
  return c.type === 'dm' ? avatarOf(members, othersIn(c, meId)[0]) : null
}
