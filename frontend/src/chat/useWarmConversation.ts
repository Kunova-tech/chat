// 点了通知（或冷启动直接打开一个会话的地址）时，会话页要等「我是谁 → 团队 → 会话列表」一层层回来才开始拉消息，
// 一个接一个地等，手机网络上看得出来慢。地址里一有会话 id 就先把消息拉起来，和列表同时在路上
import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { warmConversation } from './sync'

const CONVERSATION_PATH = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i

/** 地址里的会话 id：/chat/c/{id}、/t/{团队}/c/{id}、/activity/c/{id}…；/files/chats/{id}、/platform/c/{公司} 不算 */
export function conversationInPath(pathname: string): string | null {
  if (!/^\/(chat|t|activity)\//.test(pathname)) return null
  return CONVERSATION_PATH.exec(pathname)?.[1] ?? null
}

export function useWarmConversation() {
  const { pathname } = useLocation()
  const id = conversationInPath(pathname)
  useEffect(() => {
    if (id) warmConversation(id)
  }, [id])
}
