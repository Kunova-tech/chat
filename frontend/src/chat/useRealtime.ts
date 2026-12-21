import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useMe } from '../api/account'
import { useCallStore } from '../calls/callStore'
import { watchActivity } from '../lib/activity'
import { useMessageStore } from './messageStore'
import { reportAway, startRealtime, stopRealtime } from './realtime'

/** 登录后建立 WebSocket 连接，并开始看我在不在用（离开时同事看到黄点）；退出登录时都停掉，清掉本地消息（没发出去的由 outbox 管） */
export function useRealtime() {
  const client = useQueryClient()
  const meId = useMe().data?.id
  useEffect(() => {
    if (!meId) return
    startRealtime(client, meId)
    // 在通话里不算离开（说着话可能一直没碰屏幕和鼠标）
    const stopWatching = watchActivity(reportAway, { busy: () => useCallStore.getState().current !== null })
    return () => {
      stopWatching()
      stopRealtime()
      useMessageStore.getState().resetMessages()
    }
  }, [client, meId])
}
