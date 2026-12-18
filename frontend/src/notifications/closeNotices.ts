// 看过的会话，把它在系统通知栏里的通知收掉（像 Teams、微信，不在通知栏里越堆越多）。
// 三处的通知各收各的：Windows 版问外壳（clearNotices），安卓 App 问外壳（clearNotifications），
// 网页推送（iPhone 主屏幕、手机和电脑的浏览器）由页面自己从 service worker 里找出 tag 是这个会话的通知关掉。
import type { QueryClient } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { findConversation } from '../api/conversations'
import { desktop } from '../desktop/bridge'
import { native } from '../native/bridge'

/** 网页推送弹的通知（service worker 的 showNotification，tag 是会话 id）。不支持、拿不到时是空的 */
async function webNotices(): Promise<Notification[]> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return []
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    return (await reg?.getNotifications?.()) ?? []
  } catch {
    return []
  }
}

/** 这个会话看过了（打开了、读完了，这台或别的设备上）：收掉它在通知栏里的通知 */
export function closeNotices(conversationId: string) {
  desktop?.clearNotices?.(conversationId)
  native?.clearNotifications?.({ conversationId }).catch(() => undefined)
  void webNotices().then((list) => list.filter((n) => n.tag === conversationId).forEach((n) => n.close()))
}

/**
 * 通知栏里还挂着、会话却已经没有未读了（在别的设备上读过，当时这个页面没开着）：收掉。
 * 只管网页推送（它能列出通知栏里有哪些），只看已经拉到的会话列表，没在列表里的不动。
 * 安卓 App 有服务器发的静默「已读」推送；Windows 版靠 read.updated 和打开会话时收
 */
export async function closeReadNotices(client: QueryClient) {
  const isRead = (id: string) => findConversation(client, id)?.unreadCount === 0
  for (const n of await webNotices()) {
    if (n.tag && isRead(n.tag)) n.close()
  }
}

/** 页面回到前台、会话列表更新时扫一遍网页推送的通知（AppShell 里用一次） */
export function useCloseReadNotices() {
  const client = useQueryClient()
  useEffect(() => {
    let timer: number | undefined
    const sweep = () => {
      window.clearTimeout(timer)
      // 列表一下子更新好几份（打开时、重连补拉时）：等它们停下来再扫
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'visible') void closeReadNotices(client)
      }, 1000)
    }
    sweep()
    document.addEventListener('visibilitychange', sweep)
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'success') sweep()
    })
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', sweep)
      unsubscribe()
    }
  }, [client])
}
