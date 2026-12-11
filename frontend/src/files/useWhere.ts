import { useMemo } from 'react'
import { useMyConversations, type ConversationChoice } from '../calendar/useMyConversations'

/** 文件发在哪里：频道去掉开头的「# 」（图标已经画了 #），私聊是对方，小群是群名 */
export interface Where {
  kind: 'channel' | 'group' | 'dm' | 'self'
  label: string
  /** 私聊的对方（画头像用） */
  peer?: { id: string; displayName: string; avatarUrl: string | null }
}

/** 按会话 id 查名字。和聊天、团队页共用缓存；还没拿到的会话返回 null */
export function useWhere(): (conversationId: string) => Where | null {
  const choices = useMyConversations()
  const byId = useMemo(() => new Map(choices.map((c) => [c.id, c])), [choices])
  return (id) => {
    const c: ConversationChoice | undefined = byId.get(id)
    if (!c) return null
    return {
      kind: c.kind,
      label: c.kind === 'channel' ? c.label.replace(/^# /, '') : c.label,
      peer: c.kind === 'dm' ? c.others?.[0] : undefined,
    }
  }
}
