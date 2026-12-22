import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 假的 STOMP 客户端：记下配置，数 activate / deactivate 的次数，测试里手动连上、断开、收心跳
const fake = vi.hoisted(() => {
  const state = {
    config: null as null | {
      onConnect: () => void
      onWebSocketClose: () => void
      onHeartbeatReceived: () => void
    },
    connected: false,
    activations: 0,
    forcedDeactivations: 0,
  }
  class Client {
    constructor(config: typeof state.config) {
      state.config = config
    }
    get connected() {
      return state.connected
    }
    activate() {
      state.activations++
    }
    deactivate(options?: { force?: boolean }) {
      if (options?.force) state.forcedDeactivations++
      // 真的库强制断开时也会报一次连接关了
      if (state.connected) {
        state.connected = false
        state.config!.onWebSocketClose()
      }
      return Promise.resolve()
    }
    forceDisconnect() {}
    subscribe() {}
    publish() {}
  }
  return { state, Client }
})
vi.mock('@stomp/stompjs', () => ({ Client: fake.Client, TickerStrategy: { Interval: 'interval', Worker: 'worker' } }))

const { CONNECT_TIMEOUT_MS, probeWorkerAgainForTests, startRealtime, stopRealtime, useConnection } = await import('./realtime')

const connect = () => {
  fake.state.connected = true
  fake.state.config!.onConnect()
}
let visibility: DocumentVisibilityState = 'visible'
const setVisibility = (next: DocumentVisibilityState) => {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('coming back to the app checks the connection', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    fake.state.activations = 0
    fake.state.forcedDeactivations = 0
    startRealtime(new QueryClient(), 'u1')
    connect()
    fake.state.activations = 0
  })
  afterEach(() => {
    stopRealtime()
    fake.state.connected = false
    visibility = 'visible'
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('a connection the phone killed in the background is replaced right away, without the lost-connection banner', async () => {
    setVisibility('hidden')
    // 锁屏一分钟，这期间什么都没收到（系统把连接掐了，页面还不知道）
    await vi.advanceTimersByTimeAsync(60_000)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(1_000)

    expect(fake.state.forcedDeactivations).toBe(1)
    expect(fake.state.activations).toBe(1)
    // 自己断开重连：显示连接中，不是「连接断开」
    expect(useConnection.getState().status).toBe('connecting')
    connect()
    expect(useConnection.getState().status).toBe('online')
  })

  it('a connection that is still alive (heartbeats arrive after coming back) is left alone', async () => {
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(60_000)
    setVisibility('visible')
    // 后台攒下的心跳一回来就到了
    fake.state.config!.onHeartbeatReceived()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(fake.state.forcedDeactivations).toBe(0)
    expect(fake.state.activations).toBe(0)
    expect(useConnection.getState().status).toBe('online')
  })

  it('a short switch away does not touch the connection', async () => {
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(5_000)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(fake.state.forcedDeactivations).toBe(0)
  })

  it('already disconnected and waiting to retry: tries again at once instead of waiting', async () => {
    fake.state.connected = false
    fake.state.config!.onWebSocketClose()
    expect(useConnection.getState().status).toBe('offline')
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(30_000)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(1_000)

    expect(fake.state.activations).toBe(1)
    expect(useConnection.getState().status).toBe('connecting')
    // 还是连不上：照常显示「连接断开」
    fake.state.config!.onWebSocketClose()
    expect(useConnection.getState().status).toBe('offline')
  })
})

describe('the network coming back', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    fake.state.activations = 0
    fake.state.forcedDeactivations = 0
    startRealtime(new QueryClient(), 'u1')
    connect()
    fake.state.activations = 0
  })
  afterEach(() => {
    stopRealtime()
    fake.state.connected = false
    vi.unstubAllGlobals()
  })

  it('already disconnected: tries again at once, not after the retry wait', async () => {
    fake.state.connected = false
    fake.state.config!.onWebSocketClose()
    window.dispatchEvent(new Event('online'))
    await Promise.resolve()

    expect(fake.state.forcedDeactivations).toBe(1)
    expect(fake.state.activations).toBe(1)
    expect(useConnection.getState().status).toBe('connecting')
  })

  it('still looks connected: replaced at once without the lost-connection banner', async () => {
    window.dispatchEvent(new Event('online'))
    await Promise.resolve()

    expect(fake.state.forcedDeactivations).toBe(1)
    expect(fake.state.activations).toBe(1)
    expect(useConnection.getState().status).toBe('connecting')
  })
})

it('gives every attempt a time limit, so one stuck half-way is dropped and retried', () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
  startRealtime(new QueryClient(), 'u1')
  expect((fake.state.config as unknown as { connectionTimeout: number }).connectionTimeout).toBe(CONNECT_TIMEOUT_MS)
  stopRealtime()
  vi.unstubAllGlobals()
})

describe('heartbeats in a background thread', () => {
  const strategy = () => (fake.state.config as unknown as { heartbeatStrategy: string }).heartbeatStrategy
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    stopRealtime()
    vi.unstubAllGlobals()
  })

  it('uses a Worker for heartbeats once one has answered, so a background tab keeps its connection', async () => {
    class AnsweringWorker {
      onmessage: (() => void) | null = null
      constructor() {
        setTimeout(() => this.onmessage?.(), 0)
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', AnsweringWorker)
    await probeWorkerAgainForTests()
    startRealtime(new QueryClient(), 'u1')
    expect(strategy()).toBe('worker')
  })

  it('keeps plain timers when the Worker never answers (the site does not allow it; Chrome does not even throw)', async () => {
    vi.useFakeTimers()
    class SilentWorker {
      onmessage: (() => void) | null = null
      onerror: (() => void) | null = null
      terminate() {}
    }
    vi.stubGlobal('Worker', SilentWorker)
    const probe = probeWorkerAgainForTests()
    await vi.advanceTimersByTimeAsync(3_000)
    await probe
    startRealtime(new QueryClient(), 'u1')
    expect(strategy()).toBe('interval')
    vi.useRealTimers()
  })

  it('a Worker that refuses outright also means plain timers', async () => {
    class BlockedWorker {
      constructor() {
        throw new DOMException('blocked', 'SecurityError')
      }
    }
    vi.stubGlobal('Worker', BlockedWorker)
    await probeWorkerAgainForTests()
    startRealtime(new QueryClient(), 'u1')
    expect(strategy()).toBe('interval')
  })
})
