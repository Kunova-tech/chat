import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useMe } from '../api/account'
import { useMessageStore } from './messageStore'
import { startRealtime, stopRealtime } from './realtime'

/** 登录后建立 WebSocket 连接，退出登录时断开并清掉本地消息 */
export function useRealtime() {
  const client = useQueryClient()
  const meId = useMe().data?.id
  useEffect(() => {
    if (!meId) return
    startRealtime(client, meId)
    return () => {
      stopRealtime()
      useMessageStore.getState().reset()
    }
  }, [client, meId])
}
