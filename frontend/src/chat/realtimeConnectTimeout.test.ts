import { QueryClient } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { CONNECT_TIMEOUT_MS, startRealtime, stopRealtime, useConnection } from './realtime'

// 用真的 stompjs：一个永远连不上（握手卡住、没有回音）的 WebSocket，以前会让页面一直停在连接中 / 连接断开
const sockets: StuckSocket[] = []
class StuckSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = 0
  binaryType = 'blob'
  onopen: (() => void) | null = null
  onclose: ((e: unknown) => void) | null = null
  onerror: (() => void) | null = null
  onmessage: (() => void) | null = null
  constructor() {
    sockets.push(this)
  }
  send() {}
  close() {
    this.readyState = 3
  }
}

afterEach(() => {
  stopRealtime()
  sockets.length = 0
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('an attempt that never gets an answer is dropped after the time limit and a new one is made', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', StuckSocket)
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
  startRealtime(new QueryClient(), 'u1')
  await vi.advanceTimersByTimeAsync(0)
  expect(sockets).toHaveLength(1)

  // 卡住的那次到时间被丢掉，等一下重试间隔，又开了一个新的
  await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + 2_000 + 100)
  expect(sockets[0].readyState).toBe(StuckSocket.CLOSED)
  expect(sockets).toHaveLength(2)
  expect(useConnection.getState().status).toBe('connecting')
})
