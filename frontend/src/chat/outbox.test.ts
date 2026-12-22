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

/** 本机发件箱里存着的，按放进来的先后 */
const stored = () =>
  Object.keys(localStorage).filter((k) => k.startsWith('chat:outbox/'))
    .map((key) => ({ key, ...(JSON.parse(localStorage.getItem(key)!) as { at: number; item: { body: string; clientMsgId: string } }) }))
    .sort((a, b) => a.at - b.at)
const storedBodies = () => stored().map((s) => s.item.body)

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
    expect(stored()).toEqual([])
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
    expect(stored()).toEqual([])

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
    expect(storedBodies()).toEqual(['登录过期前写的'])

    net.online = true
    first.keepOutboxFor('u1')
    first.retryPending()
    await vi.waitFor(() => expect(first.store().pending.c1).toEqual([]))
  })

  // 真的浏览器只把 storage 事件发给别的标签页；这里两份模块都在一个窗口里，手动发
  const removeElsewhere = (body: string) => {
    const { key } = stored().find((s) => s.item.body === body)!
    const oldValue = localStorage.getItem(key)
    localStorage.removeItem(key)
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: null }))
  }

  it('two tabs saving at the very same moment: neither message is lost', async () => {
    const one = await reload()
    one.keepOutboxFor('u1')
    const two = await reload()
    two.keepOutboxFor('u1')
    // 第一页读完、正要写的时候，第二页整个存完了
    const write = Storage.prototype.setItem
    let between: (() => void) | null = () => void two.send('c2', { body: '第二页' })
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      const run = between
      between = null
      run?.()
      write.call(this, key, value)
    })
    one.send('c1', { body: '第一页' })
    spy.mockRestore()
    await settle()
    expect(storedBodies().sort()).toEqual(['第一页', '第二页'].sort())

    net.online = true
    const after = await reload()
    after.keepOutboxFor('u1')
    await vi.waitFor(() => expect(Object.values(after.store().pending).flat()).toEqual([]))
    expect(net.stored.size).toBe(2)
  })

  it('messages saved by the version before (all in one entry) are taken over in order', async () => {
    const old = (body: string) => ({ clientMsgId: `id-${body}`, conversationId: 'c1', body, status: 'sending', replyToId: null })
    localStorage.setItem('chat:outbox', JSON.stringify({ user: 'u1', pending: [old('一'), old('二'), old('三')] }))
    const page = await reload()
    page.keepOutboxFor('u1')
    expect(pendingOf(page).map(([body]) => body)).toEqual(['一', '二', '三'])
    expect(localStorage.getItem('chat:outbox')).toBeNull()
    expect(storedBodies()).toEqual(['一', '二', '三'])
  })

  it('two tabs offline: both tabs\' messages are kept and each arrives once after a reload', async () => {
    const one = await reload()
    one.keepOutboxFor('u1')
    const two = await reload()
    two.keepOutboxFor('u1')
    one.send('c1', { body: '第一页' })
    two.send('c2', { body: '第二页' })
    one.send('c1', { body: '第一页又一条' })
    await settle()
    expect(storedBodies()).toEqual(['第一页', '第二页', '第一页又一条'])

    net.online = true
    const after = await reload()
    after.keepOutboxFor('u1')
    await vi.waitFor(() => expect(Object.values(after.store().pending).flat()).toEqual([]))
    expect(net.stored.size).toBe(3)
    const c1 = net.calls.filter((c) => c.conversationId === 'c1').slice(-2)
    expect(c1.map((c) => c.body)).toEqual(['第一页', '第一页又一条'])
  })

  it('sending in one tab leaves what the other tab has not sent', async () => {
    const one = await reload()
    one.keepOutboxFor('u1')
    const two = await reload()
    two.keepOutboxFor('u1')
    one.send('c1', { body: '还在等' })
    await settle()
    net.online = true
    two.send('c2', { body: '发出去了' })
    await vi.waitFor(() => expect(pendingOf(two, 'c2')).toEqual([]))
    expect(storedBodies()).toEqual(['还在等'])
  })

  it('sent, deleted or signed out in another tab: dropped here too, not sent nor saved again', async () => {
    const one = await reload()
    one.keepOutboxFor('u1')
    one.send('c1', { body: '甲' })
    one.send('c2', { body: '乙' })
    await settle()
    const { item } = stored()[0]
    removeElsewhere('甲')
    expect(pendingOf(one)).toEqual([])
    expect(pendingOf(one, 'c2')).toEqual([['乙', 'sending']])
    expect(storedBodies()).toEqual(['乙'])

    // 那一页退出、换人登录了：这一页不能用新的登录替上一个人发，也不能动新来的人存的
    localStorage.setItem('chat:outbox/u2/z', JSON.stringify({ at: 1, item: { ...item, clientMsgId: 'z', body: '丙' } }))
    removeElsewhere('乙')
    expect(pendingOf(one, 'c2')).toEqual([])
    net.online = true
    net.calls.length = 0
    one.retryPending()
    await settle()
    expect(net.calls).toEqual([])
    expect(stored().map((s) => s.key)).toEqual(['chat:outbox/u2/z'])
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
