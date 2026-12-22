import { QueryClient } from '@tanstack/react-query'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Message } from '../api/types'

// 假的服务器：拉消息时按 after 回补拉的那一页（catchUp，只回一次），不带 after 回最新一页；记下每次是怎么拉的
const server = vi.hoisted(() => ({
  calls: [] as { conversationId: string; after?: number; before?: number; limit?: number }[],
  catchUp: null as null | { status?: number; messages?: unknown[]; hasMore?: boolean; syncSeq?: number },
  latest: [] as unknown[],
}))

vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  fetchMessages: vi.fn(async (conversationId: string, opts: { after?: number; before?: number; limit?: number }) => {
    server.calls.push({ conversationId, ...opts })
    if (opts.after !== undefined) {
      // 只用一次：之后再补拉就是「没有新的了」（真的服务器上同步位置会往前走）
      const r = server.catchUp ?? {}
      server.catchUp = null
      if (r.status) {
        const { ApiError } = await import('../api/client')
        throw new ApiError(r.status, 'not_found')
      }
      return { messages: r.messages ?? [], hasMore: r.hasMore ?? false, syncSeq: r.syncSeq ?? opts.after, hiddenIds: [], clearedSeq: 0 }
    }
    return { messages: server.latest, hasMore: false, syncSeq: 9000, clearedSeq: 0 }
  }),
}))

const message = (seq: number, patch: Partial<Message> = {}): Message =>
  ({
    id: `m${seq}`, conversationId: 'c1', seq, updatedSeq: seq, senderId: 'u2', clientMsgId: `x${seq}`, body: `第 ${seq} 条`,
    replyToId: null, replyTo: null, mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null,
    deletedAt: null, createdAt: '2026-12-21T09:00:00Z', systemEvent: null, ...patch,
  }) as Message

const chats = [{ id: 'c1', name: null, type: 'dm' } as unknown as Conversation]

/** 模拟刷新页面：模块全部重新加载、换一个新的查询缓存，只剩 IndexedDB */
const reload = async () => {
  vi.resetModules()
  const [cache, sync, { useMessageStore }] = await Promise.all([import('./localCache'), import('./sync'), import('./messageStore')])
  const client = new QueryClient()
  return { ...cache, ...sync, client, store: () => useMessageStore.getState() }
}

/** 第一次打开：登录的是 u1，问到了我是谁、聊天列表，打开 c1 看了 count 条 */
async function firstVisit(count: number) {
  const page = await reload()
  page.startLocalCache(page.client)
  page.keepLocalCacheFor('u1')
  page.client.setQueryData(['me'], { id: 'u1', displayName: '我' })
  page.client.setQueryData(['chats'], chats)
  page.store().merge('c1', Array.from({ length: count }, (_, i) => message(i + 1)), { loaded: true, hasOlder: false, syncSeq: count })
  // 存是攒一下再存的（停下来半秒）
  await new Promise((r) => setTimeout(r, 800))
  return page
}

const bodies = (page: Awaited<ReturnType<typeof reload>>) => page.store().byConversation.c1?.messages.map((m) => m.body) ?? []

describe('local cache', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    server.calls.length = 0
    server.catchUp = null
    server.latest = []
  })
  afterEach(() => vi.unstubAllGlobals())

  it('after a reload the chat list and who I am are there before the server answers', async () => {
    await firstVisit(3)
    const after = await reload()
    after.startLocalCache(after.client)
    await vi.waitFor(() => expect(after.client.getQueryData(['chats'])).toEqual(chats))
    expect(after.client.getQueryData(['me'])).toEqual({ id: 'u1', displayName: '我' })
    // 标成旧的：页面照常马上去服务器拉新的
    expect(after.client.getQueryState(['chats'])!.dataUpdatedAt).toBeLessThan(Date.now())
  })

  it('people looked up anywhere are remembered together; any group of them is there after a reload', async () => {
    const first = await reload()
    first.startLocalCache(first.client)
    first.keepLocalCacheFor('u1')
    first.client.setQueryData(['me'], { id: 'u1', displayName: '我' })
    // 聊天列表问的是 u1,u2，资料面板问的是 u2,u3
    first.client.setQueryData(['users', 'ids', 'u1,u2'], [{ id: 'u1', displayName: '我' }, { id: 'u2', displayName: '乙' }])
    first.client.setQueryData(['users', 'ids', 'u2,u3'], [{ id: 'u2', displayName: '乙' }, { id: 'u3', displayName: '丙' }])
    await new Promise((r) => setTimeout(r, 800))

    const after = await reload()
    after.startLocalCache(after.client)
    await vi.waitFor(() => expect(after.client.getQueryData(['me'])).toBeDefined())
    // 读出来以后才问的一组（页面后来才画到的地方）
    after.client.getQueryCache().build(after.client, { queryKey: ['users', 'ids', 'u1,u2'] })
    expect(after.client.getQueryData(['users', 'ids', 'u1,u2'])).toEqual([{ id: 'u1', displayName: '我' }, { id: 'u2', displayName: '乙' }])
    after.client.getQueryCache().build(after.client, { queryKey: ['users', 'ids', 'u1,u3'] })
    expect(after.client.getQueryData(['users', 'ids', 'u1,u3'])).toEqual([{ id: 'u1', displayName: '我' }, { id: 'u3', displayName: '丙' }])
    // 有不认识的人：不填（不然那个人会显示成「已离开的成员」），等服务器
    after.client.getQueryCache().build(after.client, { queryKey: ['users', 'ids', 'u1,u9'] })
    expect(after.client.getQueryData(['users', 'ids', 'u1,u9'])).toBeUndefined()
  })

  it('opening a conversation shows the saved messages at once, then only fetches what changed since', async () => {
    await firstVisit(3)
    const after = await reload()
    after.startLocalCache(after.client)
    server.catchUp = { messages: [message(3, { body: '第 3 条（改过）', updatedSeq: 5 }), message(4)], syncSeq: 5 }
    await after.loadLatest('c1')
    expect(bodies(after)).toEqual(['第 1 条', '第 2 条', '第 3 条（改过）', '第 4 条'])
    // 没拉最新一页，是从存着的位置往后补的
    expect(server.calls.filter((c) => c.after === undefined)).toEqual([])
    expect(server.calls[0]).toMatchObject({ conversationId: 'c1', after: 3 })
    expect(after.store().byConversation.c1.syncSeq).toBe(5)
  })

  it('only the newest 50 are kept; older ones are fetched again when scrolling up', async () => {
    await firstVisit(80)
    const after = await reload()
    after.startLocalCache(after.client)
    await after.loadLatest('c1')
    expect(bodies(after)).toHaveLength(50)
    expect(bodies(after)[0]).toBe('第 31 条')
    expect(after.store().byConversation.c1.hasOlder).toBe(true)
  })

  it('saved too long ago (more changed than one catch-up page): uses the latest page instead, no gap', async () => {
    await firstVisit(3)
    const after = await reload()
    after.startLocalCache(after.client)
    server.catchUp = { messages: [message(4)], hasMore: true, syncSeq: 400 }
    server.latest = [message(8999), message(9000)]
    await after.loadLatest('c1')
    expect(bodies(after)).toEqual(['第 8999 条', '第 9000 条'])
  })

  it('no longer a member (404): the saved messages are dropped, also from this device', async () => {
    await firstVisit(3)
    const after = await reload()
    after.startLocalCache(after.client)
    server.catchUp = { status: 404 }
    await expect(after.loadLatest('c1')).rejects.toMatchObject({ status: 404 })
    expect(after.store().byConversation.c1).toBeUndefined()

    const again = await reload()
    again.startLocalCache(again.client)
    server.catchUp = null
    server.latest = [message(1, { body: '服务器上的' })]
    await again.loadLatest('c1')
    expect(bodies(again)).toEqual(['服务器上的'])
  })

  it('offline: the saved messages stay on screen without an error, and catch up once connected', async () => {
    await firstVisit(2)
    const after = await reload()
    after.startLocalCache(after.client)
    // 断网时打开（这时候问服务器都失败）：不报错（报错会在消息上面盖一条「连不上服务器」）
    const { ApiError } = await import('../api/client')
    const { fetchMessages } = await import('../api/conversations')
    vi.mocked(fetchMessages).mockRejectedValueOnce(new ApiError(0, 'network')).mockRejectedValueOnce(new ApiError(0, 'network'))
    await expect(after.openConversation('c1')).resolves.toBeUndefined()
    expect(bodies(after)).toEqual(['第 1 条', '第 2 条'])
    // 连上了（realtime 第一次连上时叫 catchUpStale）
    server.catchUp = { messages: [message(3, { body: '断网时来的' })], syncSeq: 3 }
    after.catchUpStale()
    await vi.waitFor(() => expect(bodies(after)).toEqual(['第 1 条', '第 2 条', '断网时来的']))
  })

  it('someone else signing in on this device sees nothing of it', async () => {
    await firstVisit(3)
    const after = await reload()
    after.startLocalCache(after.client)
    after.keepLocalCacheFor('u2')
    await after.loadLatest('c1')
    expect(after.client.getQueryData(['chats'])).toBeUndefined()
    // 拉的是最新一页，没用上一个人存着的（不会从它存的位置 3 往后补）
    expect(server.calls[0].after).toBeUndefined()
    expect(server.calls.some((c) => c.after === 3)).toBe(false)

    const third = await reload()
    third.startLocalCache(third.client)
    await new Promise((r) => setTimeout(r, 50))
    expect(third.client.getQueryData(['me'])).toBeUndefined()
  })

  it('a conversation opened just before the page closes is saved too', async () => {
    const first = await reload()
    first.startLocalCache(first.client)
    first.keepLocalCacheFor('u1')
    first.client.setQueryData(['me'], { id: 'u1', displayName: '我' })
    first.store().merge('c1', [message(1)], { loaded: true, hasOlder: false, syncSeq: 1 })
    // 不等攒的那半秒：页面马上关了
    window.dispatchEvent(new Event('pagehide'))
    await new Promise((r) => setTimeout(r, 50))
    const after = await reload()
    after.startLocalCache(after.client)
    await after.loadLatest('c1')
    expect(bodies(after)).toEqual(['第 1 条'])
    expect(server.calls[0].after).toBe(1)
  })

  it('signed out by the server (disabled, password reset, expired): cleared at once, not left for the next person', async () => {
    const first = await firstVisit(3)
    // 守卫、401 处理、重连时问的「还登录着吗」都是这样把人请出去的
    first.client.setQueryData(['me'], null)
    await new Promise((r) => setTimeout(r, 50))
    const after = await reload()
    after.startLocalCache(after.client)
    await after.loadLatest('c1')
    expect(after.client.getQueryData(['chats'])).toBeUndefined()
    expect(server.calls[0].after).toBeUndefined()
  })

  it('a conversation already on screen that cannot catch up (offline): no error, caught up once connected', async () => {
    const page = await reload()
    page.store().merge('c1', [message(1)], { loaded: true, hasOlder: false, syncSeq: 1 })
    const { ApiError } = await import('../api/client')
    const { fetchMessages } = await import('../api/conversations')
    vi.mocked(fetchMessages).mockRejectedValueOnce(new ApiError(0, 'network'))
    await expect(page.openConversation('c1')).resolves.toBeUndefined()
    server.catchUp = { messages: [message(2)], syncSeq: 2 }
    page.catchUpStale()
    await vi.waitFor(() => expect(bodies(page)).toEqual(['第 1 条', '第 2 条']))
    // 服务器明确拒绝（不再是成员）照样报出来
    vi.mocked(fetchMessages).mockRejectedValueOnce(new ApiError(404, 'not_found'))
    await expect(page.openConversation('c1')).rejects.toMatchObject({ status: 404 })
  })

  it('who I am taken from this device: unsent messages and drafts are claimed at once, not after the server is asked again', async () => {
    await firstVisit(3)
    const after = await reload()
    const adopt = vi.fn()
    after.startLocalCache(after.client, adopt)
    // 「我是谁」一分钟内不再问服务器：只靠这一下把没发出去的、草稿放回来
    await vi.waitFor(() => expect(adopt).toHaveBeenCalledWith('u1'))
    expect(after.client.getQueryData(['me'])).toMatchObject({ id: 'u1' })
  })

  it('the server already said it is someone else: what is saved here is not claimed for them', async () => {
    await firstVisit(3)
    const after = await reload()
    const adopt = vi.fn()
    after.client.setQueryData(['me'], { id: 'u9' })
    after.keepLocalCacheFor('u9')
    after.startLocalCache(after.client, adopt)
    await new Promise((r) => setTimeout(r, 50))
    expect(adopt).not.toHaveBeenCalled()
  })

  it.each(['first page', 'catch-up', 'older page'])(
    'a request (%s) still on its way when signing out is not put back, nor saved under the next person',
    async (kind) => {
      const page = await firstVisit(3)
      const { fetchMessages } = await import('../api/conversations')
      let answer!: () => void
      vi.mocked(fetchMessages).mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve({ messages: [message(7, { body: '上一个人的' })], hasMore: false, syncSeq: 7, clearedSeq: 0 } as never))),
      )
      if (kind === 'first page') page.store().forget('c1')
      const asked = kind === 'first page' ? page.loadLatest('c1') : kind === 'catch-up' ? page.catchUp('c1') : page.loadOlder('c1')
      await vi.waitFor(() => expect(answer).toBeTypeOf('function'))

      page.clearLocalCache()
      await new Promise((r) => setTimeout(r, 20))
      page.keepLocalCacheFor('u2')
      page.client.setQueryData(['me'], { id: 'u2', displayName: '乙' })
      // 下一个人在同一个群里：自己拉，不等、也不用上一个人的那个请求
      server.latest = [message(8, { body: '乙拉到的' })]
      await page.loadLatest('c1')
      expect(bodies(page)).toEqual(['乙拉到的'])
      answer()
      await asked
      expect(bodies(page)).toEqual(['乙拉到的'])

      await new Promise((r) => setTimeout(r, 700))
      const after = await reload()
      after.startLocalCache(after.client)
      server.catchUp = { messages: [] }
      await after.openConversation('c1')
      expect(bodies(after)).toEqual(['乙拉到的'])
    },
  )

  it('signing out clears it', async () => {
    const first = await firstVisit(3)
    first.clearLocalCache()
    await new Promise((r) => setTimeout(r, 50))
    // 内存里拉下来的也清掉（等页面撤下来以后）；没发出去的（pending）留给 outbox 管
    expect(first.store().byConversation.c1).toBeUndefined()
    const after = await reload()
    after.startLocalCache(after.client)
    await after.loadLatest('c1')
    expect(after.client.getQueryData(['chats'])).toBeUndefined()
    expect(server.calls[0].after).toBeUndefined()
  })
})
