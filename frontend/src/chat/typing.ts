// 「正在输入」：自己打字时告诉服务器，别人打字时记下来给输入框上方那一行用。见 docs/events.md 的 typing
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { post } from '../api/client'

/** 打字时最多每 3 秒报一次 */
const REPORT_EVERY = 3000
/** 别人的「正在输入」这么久没再收到就收起（对方每 3 秒报一次，留点余量） */
const SHOW_FOR = 6000

// ---- 自己打字 ----

const lastReport = new Map<string, number>()

/** 输入框里的字变了：有字就（限频）报「在打字」，清空了（包括发出去以后）报「停了」。失败不管，只是个提示 */
export function reportTyping(conversationId: string, text: string, now = Date.now()) {
  const last = lastReport.get(conversationId)
  if (text.trim() === '') {
    if (last === undefined) return
    lastReport.delete(conversationId)
    void post<void>(`/api/conversations/${conversationId}/typing`, { typing: false }).catch(() => {})
    return
  }
  if (last !== undefined && now - last < REPORT_EVERY) return
  lastReport.set(conversationId, now)
  void post<void>(`/api/conversations/${conversationId}/typing`, { typing: true }).catch(() => {})
}

/** 测试用：忘掉报过的时间 */
export function resetTypingReports() {
  lastReport.clear()
}

// ---- 别人打字 ----

interface TypingState {
  /** 会话 → 谁 → 到什么时候收起 */
  byConversation: Record<string, Record<string, number>>
}

export const useTypingStore = create<TypingState>()(() => ({ byConversation: {} }))

/** 收到推送 typing：开始的记下（到时自动收起），停了的拿掉 */
export function applyTyping(conversationId: string, userId: string, typing: boolean, now = Date.now()) {
  useTypingStore.setState((s) => {
    const current = { ...(s.byConversation[conversationId] ?? {}) }
    if (typing) current[userId] = now + SHOW_FOR
    else if (userId in current) delete current[userId]
    else return s
    return { byConversation: { ...s.byConversation, [conversationId]: current } }
  })
}

/** 这个人的消息到了：他就不算在打字了 */
export function clearTyping(conversationId: string, userId: string) {
  applyTyping(conversationId, userId, false)
}

/** 这个会话里现在在打字的人（不含自己），按开始的先后。到时间的自己消失 */
export function useTypingIn(conversationId: string, meId: string): string[] {
  const entries = useTypingStore((s) => s.byConversation[conversationId])
  const [now, setNow] = useState(() => Date.now())
  const active = Object.entries(entries ?? {})
    .filter(([id, until]) => id !== meId && until > now)
    .map(([id]) => id)
  const soonest = Math.min(...Object.values(entries ?? {}).filter((u) => u > now))

  // 最早到期的那个人到点了，重新算一遍（新来的到期时间总比上次算的 now 晚，不用另外刷新；已经过期的这里马上就算）
  useEffect(() => {
    if (!Number.isFinite(soonest)) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, soonest - Date.now()) + 20)
    return () => window.clearTimeout(timer)
  }, [soonest])

  return active
}
