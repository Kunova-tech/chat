import { Client } from '@stomp/stompjs'

/**
 * WebSocket 推送客户端（ADR-003、ADR-007）。
 * 只负责接收事件；发消息走 HTTP 接口。断线后 stompjs 自动重连，
 * 重连成功时调用 onReconnect，由调用方按 seq 补拉漏掉的消息。
 * 冲刺 2 接入；骨架阶段还没有地方调用它。
 */
export function createRealtimeClient(onReconnect: () => void): Client {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  let connectedBefore = false

  return new Client({
    brokerURL: `${scheme}://${location.host}/ws`,
    reconnectDelay: 3_000,
    heartbeatIncoming: 10_000,
    heartbeatOutgoing: 10_000,
    onConnect: () => {
      if (connectedBefore) onReconnect()
      connectedBefore = true
    },
  })
}
