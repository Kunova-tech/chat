// 桌面版：任务栏未读数、点系统通知后跳到会话。网页版装成应用（PWA）时也在任务栏图标上显示未读数，普通标签页里什么都不做
import { useQueries } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api/client'
import { chatsKey, conversationsKey } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { desktop } from './bridge'
import { isInstalledApp, setAppBadge } from './install'
import { totalUnread } from './unread'

// 打开页面以后不会从标签页变成应用窗口（装好后浏览器会另开一个窗口），算一次就够
const badgeInApp = desktop === undefined && isInstalledApp()

export function useDesktopIntegration(teams: Team[]) {
  const navigate = useNavigate()
  const enabled = desktop !== undefined || badgeInApp
  // 聊天列表和每个团队的频道列表（和侧栏用同一份缓存，推送来了会跟着更新）
  const lists = useQueries({
    queries: [
      { queryKey: chatsKey, queryFn: () => api<Conversation[]>('/api/chats'), enabled },
      ...teams.map((team) => ({
        queryKey: conversationsKey(team.id),
        queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
        enabled,
      })),
    ],
  })
  const count = totalUnread(lists.map((q) => q.data))

  useEffect(() => {
    desktop?.setUnreadCount(count)
    if (badgeInApp) setAppBadge(count)
  }, [count])

  // 退出登录、关掉页面时清掉角标
  useEffect(
    () => () => {
      desktop?.setUnreadCount(0)
      if (badgeInApp) setAppBadge(0)
    },
    [],
  )

  useEffect(() => {
    if (!desktop) return
    return desktop.onNavigate((url) => {
      if (url.startsWith('/') && !url.startsWith('//')) navigate(url)
    })
  }, [navigate])
}
