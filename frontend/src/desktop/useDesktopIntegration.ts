// 桌面版：任务栏未读数、点系统通知后跳到会话。在浏览器里什么都不做
import { useQueries } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api/client'
import { chatsKey, conversationsKey } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { desktop } from './bridge'
import { totalUnread } from './unread'

export function useDesktopIntegration(teams: Team[]) {
  const navigate = useNavigate()
  // 聊天列表和每个团队的频道列表（和侧栏用同一份缓存，推送来了会跟着更新）
  const lists = useQueries({
    queries: [
      { queryKey: chatsKey, queryFn: () => api<Conversation[]>('/api/chats'), enabled: desktop !== undefined },
      ...teams.map((team) => ({
        queryKey: conversationsKey(team.id),
        queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
        enabled: desktop !== undefined,
      })),
    ],
  })
  const count = totalUnread(lists.map((q) => q.data))

  useEffect(() => {
    desktop?.setUnreadCount(count)
  }, [count])

  // 退出登录、关掉页面时清掉角标
  useEffect(() => () => desktop?.setUnreadCount(0), [])

  useEffect(() => {
    if (!desktop) return
    return desktop.onNavigate((url) => {
      if (url.startsWith('/') && !url.startsWith('//')) navigate(url)
    })
  }, [navigate])
}
