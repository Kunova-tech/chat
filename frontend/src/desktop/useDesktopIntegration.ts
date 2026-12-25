// 桌面版：任务栏未读数、点系统通知后跳到会话。在浏览器里什么都不做
import { useQueries } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../api/client'
import { chatsKey, conversationsKey } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { useShotSuggestion } from '../chat/shotSuggestion'
import { screenshotName } from '../snip/captureWeb'
import { ownImageFromShell } from '../snip/ownImage'
import { usePendingShot } from '../snip/pendingShot'
import { desktop } from './bridge'
import { totalUnread } from './unread'

export function useDesktopIntegration(teams: Team[]) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const path = useRef(pathname)
  useEffect(() => {
    path.current = pathname
  }, [pathname])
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

  // 桌面版框选截图后点了「发到聊天」：交给当前会话的输入框（标注好的直接放进附件，旧外壳的在截图编辑器里打开）。没开着会话就先去聊天页（会打开上次的聊天）
  useEffect(() => {
    if (!desktop?.onSnipShot) return
    return desktop.onSnipShot((png, info) => {
      // 外壳同时把它放进了剪贴板：已经交到输入框了，不再问一次「要发吗」（「剪贴板变了」的通知可能先到，也可能后到）
      ownImageFromShell()
      useShotSuggestion.getState().drop()
      const file = new File([png.slice()], screenshotName(t('snip.filePrefix')), { type: 'image/png' })
      usePendingShot.getState().put(file, info?.annotated === true)
      if (!/\/c\/[^/]+$/.test(path.current)) navigate('/chat')
    })
  }, [navigate, t])
}
