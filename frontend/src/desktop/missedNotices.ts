// 桌面版断线期间漏掉的通知，重新连上后补弹。
//
// 服务器的 notification 事件只发给当时连着的设备。Windows 开了节能模式、电脑睡眠过、网络晃了一下时连接会断一会儿，
// 这期间的消息重连后会补拉进聊天里，但通知就没了，同事反映「节能模式下通知没弹出来」。
// 服务器给每条通知一个越来越大的号（noticeId），记着每人最近半小时的（RecentNotices.java）。这里记着收到过的最大号：
// 第一次连上时问一次现在的号当起点（之前的不补），之后每次重连拿这之后的，同一个会话只弹最新的一条。

import { api } from '../api/client'
import type { NotificationNotice } from '../api/types'

export interface MissedNotice extends NotificationNotice {
  noticeId: number
}

interface Recent {
  latest: number
  items: MissedNotice[]
}

/** 收到过的最大号；null 是还没拿到起点 */
let lastNoticeId: number | null = null

/** 经 WebSocket 收到了一条通知：记下它的号，重连后从这之后补 */
export function noteNotice(noticeId: number | undefined) {
  if (typeof noticeId !== 'number' || !Number.isFinite(noticeId)) return
  lastNoticeId = Math.max(lastNoticeId ?? 0, noticeId)
}

/**
 * 连上了（第一次或重连）：第一次只拿起点；之后把漏掉的交给 show 弹出来。
 * show 收到的是 (会话 id 或 null, 内容)，和 notification 事件一样处理。请求失败就算了，下次重连再试
 */
export async function catchUpNotices(show: (conversationId: string | null, notice: MissedNotice) => void) {
  const after = lastNoticeId
  let recent: Recent
  try {
    recent = await api<Recent>(after === null ? '/api/notifications/recent' : `/api/notifications/recent?after=${after}`)
  } catch {
    return
  }
  if (after === null) {
    // 起点：拿到之前要是已经收到了通知，用大的那个
    lastNoticeId = Math.max(lastNoticeId ?? 0, recent.latest)
    return
  }
  // 号都比起点大才补（请求在路上时 WebSocket 又收到了更新的，就不重复弹）
  const fresh = recent.items.filter((n) => n.noticeId > (lastNoticeId ?? 0))
  lastNoticeId = Math.max(lastNoticeId ?? 0, recent.latest, ...fresh.map((n) => n.noticeId))
  // 同一个会话（日历提醒按 tag）只弹最新的一条，免得一连串弹出来
  const newest = new Map<string, MissedNotice>()
  for (const notice of fresh) newest.set(notice.conversationId ?? notice.tag, notice)
  for (const notice of newest.values()) show(notice.conversationId ?? null, notice)
}

/** 测试用：忘掉起点 */
export function resetMissedNoticesForTests() {
  lastNoticeId = null
}
