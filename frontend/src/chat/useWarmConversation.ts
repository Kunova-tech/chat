// 点了通知（或冷启动直接打开一个会话的地址）时，会话页要等「我是谁 → 团队 → 会话列表」一层层回来才开始拉消息，
// 一个接一个地等，手机网络上看得出来慢。地址里一有会话 id 就先把消息拉起来，和列表同时在路上
import type { QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { prefetchConversationList } from '../api/conversations'
import { warmConversation } from './sync'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const CONVERSATION_PATH = new RegExp(`/c/(${UUID})(?:/|$)`, 'i')
const TEAM_PATH = new RegExp(`^/(?:activity/)?t/(${UUID})/c/`, 'i')

/** 地址里的会话 id：/chat/c/{id}、/t/{团队}/c/{id}、/activity/c/{id}…；/files/chats/{id}、/platform/c/{公司} 不算 */
export function conversationInPath(pathname: string): string | null {
  if (!/^\/(chat|t|activity)\//.test(pathname)) return null
  return CONVERSATION_PATH.exec(pathname)?.[1] ?? null
}

/** 会话地址里的团队（频道 /t/{团队}/c/…、/activity/t/{团队}/c/…）；聊天是 null */
export function teamInPath(pathname: string): string | null {
  return TEAM_PATH.exec(pathname)?.[1] ?? null
}

/**
 * 页面一打开就在会话地址上（安卓 App 点通知冷启动时直接打开这个地址）：在问「我是谁」的同时就开始拉消息和会话列表，
 * 不等登录检查、外框画出来。没登录的话这两个请求回 401，什么也不影响（登录页照常出来）
 */
export function warmFromAddress(client: QueryClient, pathname: string) {
  const id = conversationInPath(pathname)
  if (!id) return
  warmConversation(id)
  prefetchConversationList(client, teamInPath(pathname))
}

export function useWarmConversation() {
  const { pathname } = useLocation()
  const id = conversationInPath(pathname)
  useEffect(() => {
    if (id) warmConversation(id)
  }, [id])
}
