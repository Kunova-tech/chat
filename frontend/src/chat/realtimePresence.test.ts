import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allLastSeenKey, chatsKey, lastSeenKey, myPresenceKey, presenceKey, readsKey, type PresenceMap } from '../api/conversations'

// 假的 STOMP 客户端：记下配置和发出去的帧，测试里手动触发连上 / 断开
const fake = vi.hoisted(() => {
  const state = {
    config: null as null | { onConnect: () => void; onWebSocketClose: () => void },
    connected: false,
    published: [] as { destination: string; body: string }[],
  }
  class Client {
    constructor(config: typeof state.config) {
      state.config = config
    }
    get connected() {
      return state.connected
    }
    activate() {}
    deactivate() {
      state.connected = false
      return Promise.resolve()
    }
    forceDisconnect() {}
    subscribe() {}
    publish(frame: { destination: string; body: string }) {
      state.published.push(frame)
    }
  }
  return { state, Client }
})
vi.mock('@stomp/stompjs', () => ({ Client: fake.Client, TickerStrategy: { Interval: 'interval', Worker: 'worker' } }))

const { handle, reportAway, showConversation, SLOW_START_MS, startRealtime, stopRealtime } = await import('./realtime')
const { useMessageStore } = await import('./messageStore')
const { reportRead } = await import('./reportRead')

const connect = () => {
  fake.state.connected = true
  fake.state.config!.onConnect()
}
const disconnect = () => {
  fake.state.connected = false
  fake.state.config!.onWebSocketClose()
}
const sent = () => fake.state.published.map((f) => ({ destination: f.destination, away: JSON.parse(f.body).away as boolean }))

describe('reporting the conversation on screen', () => {
  const viewing = () => fake.state.published.map((f) => JSON.parse(f.body).viewing as string | null)
  let focused = true
  let visible: DocumentVisibilityState = 'visible'

  beforeEach(() => {
    focused = true
    visible = 'visible'
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible)
    startRealtime(new QueryClient(), 'u1')
  })
  afterEach(() => {
    stopRealtime()
    fake.state.published = []
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('says which conversation is open, and that it is closed; again after a reconnect', () => {
    const close = showConversation('c1')
    connect()
    expect(viewing()).toEqual(['c1'])
    disconnect()
    connect()
    expect(viewing()).toEqual(['c1', 'c1'])
    // 换会话：新的先打开、旧的才关，不会把新的清掉
    const closeNext = showConversation('c2')
    close()
    expect(viewing()).toEqual(['c1', 'c1', 'c2'])
    closeNext()
    expect(viewing().at(-1)).toBeNull()
  })

  it('does not count while the window is in the background or the phone is locked', () => {
    connect()
    const close = showConversation('c1')
    focused = false
    window.dispatchEvent(new Event('blur'))
    expect(viewing()).toEqual(['c1', null])
    focused = true
    window.dispatchEvent(new Event('focus'))
    visible = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(viewing()).toEqual(['c1', null, 'c1', null])
    close()
    expect(viewing()).toHaveLength(4)
  })
})

describe('reporting my away state', () => {
  afterEach(() => {
    stopRealtime()
    fake.state.published = []
    vi.unstubAllGlobals()
  })

  it('sends only while connected and only when it changes; re-sends after a reconnect', () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    const qc = new QueryClient()
    startRealtime(qc, 'u1')
    // 还没连上：记住，不发
    reportAway(true)
    expect(sent()).toEqual([])

    connect()
    expect(sent()).toEqual([{ destination: '/app/presence', away: true }])
    reportAway(true)
    expect(sent()).toHaveLength(1)
    reportAway(false)
    expect(sent()).toEqual([
      { destination: '/app/presence', away: true },
      { destination: '/app/presence', away: false },
    ])

    // 断线期间变成离开；重连后服务器当新连接是在用的，要再报一次
    disconnect()
    reportAway(true)
    expect(sent()).toHaveLength(2)
    connect()
    expect(sent()).toHaveLength(3)
    expect(sent()[2]).toEqual({ destination: '/app/presence', away: true })

    // 又断又连，状态还是离开：照样再报
    disconnect()
    connect()
    expect(sent()).toHaveLength(4)
    expect(sent()[3].away).toBe(true)
  })

  it('every report carries a seq that only goes up, across reconnects too', () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    startRealtime(new QueryClient(), 'u1')
    connect()
    reportAway(true)
    reportAway(false)
    disconnect()
    reportAway(true)
    connect()
    const seqs = fake.state.published.map((f) => JSON.parse(f.body).seq as number)
    expect(seqs).toHaveLength(3)
    expect(seqs.every((n) => Number.isInteger(n) && n >= 0)).toBe(true)
    expect(seqs[1]).toBeGreaterThan(seqs[0])
    expect(seqs[2]).toBeGreaterThan(seqs[1])
  })

  it('a new connection that is not away sends nothing (server default is active)', () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    startRealtime(new QueryClient(), 'u1')
    connect()
    expect(sent()).toEqual([])
  })

  it('logging out and in again starts as not away', () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    startRealtime(new QueryClient(), 'u1')
    reportAway(true)
    stopRealtime()
    startRealtime(new QueryClient(), 'u1')
    connect()
    expect(sent()).toEqual([])
  })
})

describe('presence.changed', () => {
  const event = (data: { userId: string; online: boolean; status?: 'online' | 'away' | 'busy' | 'dnd' | 'brb' | 'offline' }) =>
    ({ type: 'presence.changed', conversationId: null, seq: null, occurredAt: '2026-12-07T08:00:00Z', data }) as const

  it('keeps each person status: away, online, offline', () => {
    const qc = new QueryClient()
    qc.setQueryData<PresenceMap>(presenceKey, { u2: 'online' })
    handle(qc, 'u1', event({ userId: 'u2', online: true, status: 'away' }))
    expect(qc.getQueryData(presenceKey)).toEqual({ u2: 'away' })
    handle(qc, 'u1', event({ userId: 'u3', online: true, status: 'online' }))
    expect(qc.getQueryData(presenceKey)).toEqual({ u2: 'away', u3: 'online' })
    handle(qc, 'u1', event({ userId: 'u2', online: false, status: 'offline' }))
    expect(qc.getQueryData(presenceKey)).toEqual({ u3: 'online' })
  })

  it('keeps a status the person chose: busy, do not disturb, be right back', () => {
    const qc = new QueryClient()
    qc.setQueryData<PresenceMap>(presenceKey, { u2: 'online' })
    handle(qc, 'u1', event({ userId: 'u2', online: true, status: 'dnd' }))
    expect(qc.getQueryData(presenceKey)).toEqual({ u2: 'dnd' })
    handle(qc, 'u1', event({ userId: 'u3', online: true, status: 'busy' }))
    handle(qc, 'u1', event({ userId: 'u4', online: true, status: 'brb' }))
    expect(qc.getQueryData(presenceKey)).toEqual({ u2: 'dnd', u3: 'busy', u4: 'brb' })
  })

  it('presence.chosen updates my own chosen status (set on another device)', () => {
    const qc = new QueryClient()
    qc.setQueryData(myPresenceKey, 'auto')
    handle(qc, 'u1', { type: 'presence.chosen', conversationId: null, seq: null, occurredAt: '2026-12-17T08:00:00Z', data: { status: 'dnd' } })
    expect(qc.getQueryData(myPresenceKey)).toBe('dnd')
  })

  it('going away or offline refreshes last-seen times; the list is fetched again once for many people', () => {
    stopRealtime()
    vi.useFakeTimers()
    const qc = new QueryClient()
    qc.setQueryData<PresenceMap>(presenceKey, { u2: 'online', u3: 'online' })
    const refetch = vi.spyOn(qc, 'invalidateQueries')
    qc.setQueryData(lastSeenKey('u2'), '2026-12-07T07:00:00Z')
    qc.setQueryData(allLastSeenKey, { u2: '2020-01-01T00:00:00Z', u3: '2020-01-01T00:00:00Z' })
    handle(qc, 'u1', event({ userId: 'u2', online: true, status: 'away' }))
    expect(qc.getQueryState(lastSeenKey('u2'))?.isInvalidated).toBe(true)
    const all = qc.getQueryData<Record<string, string>>(allLastSeenKey)!
    expect(Date.now() - Date.parse(all.u2)).toBeLessThan(5000)
    expect(all.u3).toBe('2020-01-01T00:00:00Z')
    // 离开着的人再下线：时间不变成刚刚
    qc.setQueryData(allLastSeenKey, { u2: '2020-01-01T00:00:00Z' })
    handle(qc, 'u1', event({ userId: 'u2', online: false, status: 'offline' }))
    expect(qc.getQueryData(allLastSeenKey)).toEqual({ u2: '2020-01-01T00:00:00Z' })
    vi.advanceTimersByTime(1000)
    expect(refetch.mock.calls.filter(([f]) => f?.queryKey === allLastSeenKey)).toHaveLength(1)
    vi.useRealTimers()
  })

  it('says how long I have been idle, counted from my last activity even after a reconnect', () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    startRealtime(new QueryClient(), 'u1')
    connect()
    reportAway(true, Date.now() - 180_000)
    disconnect()
    connect()
    const idle = fake.state.published.map((f) => JSON.parse(f.body).idleMs as number)
    expect(idle).toHaveLength(2)
    for (const ms of idle) expect(ms).toBeGreaterThanOrEqual(180_000)
    stopRealtime()
  })

  it('an event without status (older server) falls back to online', () => {
    const qc = new QueryClient()
    qc.setQueryData<PresenceMap>(presenceKey, {})
    handle(qc, 'u1', event({ userId: 'u2', online: true }))
    expect(qc.getQueryData(presenceKey)).toEqual({ u2: 'online' })
    handle(qc, 'u1', event({ userId: 'u2', online: false }))
    expect(qc.getQueryData(presenceKey)).toEqual({})
  })

  it('does nothing before presence was loaded', () => {
    const qc = new QueryClient()
    handle(qc, 'u1', event({ userId: 'u2', online: true, status: 'away' }))
    expect(qc.getQueryData(presenceKey)).toBeUndefined()
  })
})

describe('what was missed before the connection was up', () => {
  let client: QueryClient
  const outdated = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })))
    client = new QueryClient()
    client.setQueryData(chatsKey, [])
    client.setQueryData(readsKey('c1'), [])
    startRealtime(client, 'u1')
  })
  afterEach(() => {
    stopRealtime()
    fake.state.published = []
    vi.unstubAllGlobals()
  })

  const caughtUp = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/conversations/c1/messages?after=7')).length

  it('connected right away: the open conversation catches up and who has read what is fetched again, not the lists', async () => {
    useMessageStore.getState().merge('c1', [], { loaded: true, hasOlder: false, syncSeq: 7 })
    connect()
    expect(outdated(readsKey('c1'))).toBe(true)
    expect(outdated(chatsKey)).toBe(false)
    await vi.waitFor(() => expect(caughtUp()).toBe(1))
  })

  it('took a while to connect: the lists are out of date too', () => {
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + SLOW_START_MS + 100)
    connect()
    vi.mocked(Date.now).mockRestore()
    expect(outdated(chatsKey)).toBe(true)
  })

  it('the first try failed: everything the page loaded is out of date by the time it connects', () => {
    disconnect()
    connect()
    expect(outdated(readsKey('c1'))).toBe(true)
    expect(outdated(chatsKey)).toBe(true)
  })
})

describe('read reports that did not go through', () => {
  let up = false
  let client: QueryClient
  const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/conversations/c1/read').length

  beforeEach(() => {
    up = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/conversations/c1/read') return new Response(null, { status: up ? 204 : 503 })
        return new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })
      }),
    )
    client = new QueryClient()
    startRealtime(client, 'u1')
  })
  afterEach(() => {
    stopRealtime()
    fake.state.published = []
    vi.unstubAllGlobals()
  })

  it('go out again as soon as the connection is back', async () => {
    connect()
    reportRead('c1', 5)
    await vi.waitFor(() => expect(reads()).toBe(1))
    disconnect()
    up = true
    connect()
    await vi.waitFor(() => expect(reads()).toBe(2))
    disconnect()
    connect()
    await new Promise((r) => setTimeout(r, 20))
    expect(reads()).toBe(2)
  })

  // 重新连上时一边拉会话列表一边补报：列表先回来的话还写着「1 条未读」，人其实早看过了
  it('the chat list ends up without the unread badge even when it was fetched before the late report arrived', async () => {
    let seen = false
    const list = vi.fn(async () => [{ id: 'c1', unreadCount: seen ? 0 : 1 }])
    const stop = new QueryObserver(client, { queryKey: chatsKey, queryFn: list }).subscribe(() => {})
    connect()
    reportRead('c1', 5)
    await vi.waitFor(() => expect(reads()).toBe(1))
    disconnect()
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url !== '/api/conversations/c1/read') return new Response(url === '/api/calls/ringing' ? '[]' : '{}', { status: 200 })
      await new Promise((r) => setTimeout(r, 30))
      seen = true
      return new Response(null, { status: 204 })
    })
    connect()
    await vi.waitFor(() => expect(client.getQueryData(chatsKey)).toEqual([{ id: 'c1', unreadCount: 0 }]))
    stop()
  })

  // 换了人登录，不能把上一个人看过的记到他头上
  it('are dropped when signing out', async () => {
    connect()
    reportRead('c1', 5)
    await vi.waitFor(() => expect(reads()).toBe(1))
    stopRealtime()
    startRealtime(new QueryClient(), 'u2')
    connect()
    await new Promise((r) => setTimeout(r, 20))
    expect(reads()).toBe(1)
  })
})
