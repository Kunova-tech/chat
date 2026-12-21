import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Outgoing } from '../api/conversations'
import type { Message } from '../api/types'

// 假的网络：online 为假时发消息像断网一样失败（status 0），为真时服务器按 clientMsgId 去重、回一条消息
const net = vi.hoisted(() => ({
  online: false,
  reject: null as null | { status: number; code: string },
  /** 服务器那边收到过的 clientMsgId（同一个发两次只算一条，ADR-0005） */
  stored: new Map<string, string>(),
  calls: [] as { conversationId: string; clientMsgId: string; body: string }[],
}))

vi.mock('../api/conversations', async (original) => {
  return {
    ...(await original<typeof import('../api/conversations')>()),
    sendMessage: vi.fn(async (conversationId: string, clientMsgId: string, message: Outgoing) => {
      net.calls.push({ conversationId, clientMsgId, body: message.body })
      // 每次「刷新」模块都重新加载：用这时候的 ApiError，sync 才认得出来
      const { ApiError } = await import('../api/client')
      if (!net.online) throw new ApiError(0, 'network')
      if (net.reject) throw new ApiError(net.reject.status, net.reject.code)
      if (!net.stored.has(clientMsgId)) net.stored.set(clientMsgId, `m${net.stored.size + 1}`)
      const id = net.stored.get(clientMsgId)!
      return {
        id, conversationId, seq: 1, updatedSeq: 1, senderId: 'u1', clientMsgId, body: message.body, replyToId: null, replyTo: null,
        mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null,
        createdAt: '2026-12-21T09:00:00Z', systemEvent: null,
      } as unknown as Message
    }),
  }
})

/** 模拟刷新页面：模块全部重新加载，内存里的都没了，只剩 localStorage */
const reload = async () => {
  vi.resetModules()
  const [outbox, sync, { useMessageStore }] = await Promise.all([import('./outbox'), import('./sync'), import('./messageStore')])
  return { ...outbox, ...sync, store: () => useMessageStore.getState() }
}

const settle = () => new Promise((r) => setTimeout(r, 0))
const pendingOf = (page: Awaited<ReturnType<typeof reload>>, conversationId = 'c1') =>
  (page.store().pending[conversationId] ?? []).map((p) => [p.body, p.status])

describe('outbox: unsent messages survive a reload', () => {
  beforeEach(() => {
    localStorage.clear()
    net.online = false
    net.reject = null
    net.stored.clear()
    net.calls.length = 0
  })
  afterEach(() => localStorage.clear())

  it('sent while offline, then the page reloads: still there, sent once back online with the same id', async () => {
    const first = await reload()
    first.keepOutboxFor('u1')
    const a = first.send('c1', { body: '断网时发的第一条' })
    const b = first.send('c1', { body: '第二条' })
    await settle()
    expect(pendingOf(first)).toEqual([['断网时发的第一条', 'sending'], ['第二条', 'sending']])

    const after = await reload()
    // 还不知道是谁登录的时候不拿出来
    expect(pendingOf(after)).toEqual([])
    net.online = true
    after.keepOutboxFor('u1')
    expect(pendingOf(after)).toEqual([['断网时发的第一条', 'sending'], ['第二条', 'sending']])
    await vi.waitFor(() => expect(after.store().pending.c1).toEqual([]))
    // 按写的顺序、用原来的 clientMsgId 发
    expect(net.calls.slice(-2).map((c) => [c.clientMsgId, c.body])).toEqual([
      [a, '断网时发的第一条'],
      [b, '第二条'],
    ])
    expect(net.stored.size).toBe(2)
    // 发出去了，本机也不再留着
    expect(localStorage.getItem('chat:outbox')).toBeNull()
  })

  it('one that already reached the server before the reload is not sent twice', async () => {
    const first = await reload()
    first.keepOutboxFor('u1')
    const id = first.send('c1', { body: '回答丢了的那条' })
    await settle()
    // 服务器其实收到了，只是回答没回来
    net.stored.set(id, 'm1')

    net.online = true
    const after = await reload()
    after.keepOutboxFor('u1')
    await vi.waitFor(() => expect(after.store().pending.c1).toEqual([]))
    expect(net.stored.size).toBe(1)
  })

  it('a message the server refused stays after the reload as failed, and is not sent again by itself', async () => {
    net.online = true
    net.reject = { status: 403, code: 'announcement_only' }
    const first = await reload()
    first.keepOutboxFor('u1')
    first.send('c1', { body: '发不出去的' })
    await vi.waitFor(() => expect(pendingOf(first)).toEqual([['发不出去的', 'failed']]))
    const callsBefore = net.calls.length

    const after = await reload()
    after.keepOutboxFor('u1')
    await settle()
    expect(pendingOf(after)).toEqual([['发不出去的', 'failed']])
    expect(net.calls.length).toBe(callsBefore)
  })

  it('someone else signing in on this device neither sees nor sends them', async () => {
    const first = await reload()
    first.keepOutboxFor('u1')
    first.send('c1', { body: '我的消息' })
    await settle()

    net.online = true
    const after = await reload()
    after.keepOutboxFor('u2')
    await settle()
    expect(pendingOf(after)).toEqual([])
    expect(net.stored.size).toBe(0)
  })

  it('signing out clears them on this device', async () => {
    const first = await reload()
    first.keepOutboxFor('u1')
    first.send('c1', { body: '还没发的' })
    await settle()
    first.forgetOutbox()
    expect(pendingOf(first)).toEqual([])
    expect(localStorage.getItem('chat:outbox')).toBeNull()

    const after = await reload()
    after.keepOutboxFor('u1')
    expect(pendingOf(after)).toEqual([])
  })

  it('the connection closing (session expired) keeps them; the same person coming back sends them', async () => {
    const first = await reload()
    first.keepOutboxFor('u1')
    first.send('c1', { body: '登录过期前写的' })
    await settle()
    first.store().resetMessages()
    expect(pendingOf(first)).toEqual([['登录过期前写的', 'sending']])
    expect(localStorage.getItem('chat:outbox')).toContain('登录过期前写的')

    net.online = true
    first.keepOutboxFor('u1')
    first.retryPending()
    await vi.waitFor(() => expect(first.store().pending.c1).toEqual([]))
  })

  it('broken or foreign data in storage is ignored', async () => {
    localStorage.setItem('chat:outbox', '{不是 json')
    const first = await reload()
    expect(() => first.keepOutboxFor('u1')).not.toThrow()
    expect(first.store().pending).toEqual({})

    localStorage.setItem('chat:outbox', JSON.stringify({ user: 'u1', pending: [{ clientMsgId: 1 }, null, 'x'] }))
    const after = await reload()
    after.keepOutboxFor('u1')
    expect(after.store().pending).toEqual({})
  })
})
