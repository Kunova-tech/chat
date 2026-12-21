import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useMe } from '../api/account'
import { useCallStore } from '../calls/callStore'
import { watchActivity } from '../lib/activity'
import { reportAway, startRealtime, stopRealtime } from './realtime'

/**
 * 登录后建立 WebSocket 连接，并开始看我在不在用（离开时同事看到黄点）；退出登录时都停掉。
 * 内存里的消息不在这里清：退出登录、被服务器请出去由 clearLocalCache 清，换人由 keepLocalCacheFor 清。
 * 以前在这里清，开发时 React 会把组件多卸载、装回一次（StrictMode），本机缓存让消息先到了，一清就没了、也不会再拉
 */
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
    }
  }, [client, meId])
}
