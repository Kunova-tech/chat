import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useMe } from '../api/account'
import { watchActivity } from '../lib/activity'
import { useMessageStore } from './messageStore'
import { reportAway, startRealtime, stopRealtime } from './realtime'

/** 登录后建立 WebSocket 连接，并开始看我在不在用（离开时同事看到黄点）；退出登录时都停掉，清掉本地消息 */
export function useRealtime() {
  const client = useQueryClient()
  const meId = useMe().data?.id
  useEffect(() => {
    if (!meId) return
    startRealtime(client, meId)
    const stopWatching = watchActivity(reportAway)
    return () => {
      stopWatching()
      stopRealtime()
      useMessageStore.getState().reset()
    }
  }, [client, meId])
}
