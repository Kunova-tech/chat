import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { chatsKey, conversationKey } from '../api/conversations'
import type { Conversation, Message, PinnedMessage } from '../api/types'
import i18n from '../i18n'
import { seenText } from '../test/emojiText'
import { stubViewport } from '../test/media'
import { MessageItem } from './MessageItem'
import type { MemberMap } from './names'
import { PinnedBanner } from './PinnedBanner'
import { handle } from './realtime'
import { isUnreadHeld, releaseUnread } from './unreadHold'

vi.mock('./sync', () => ({ toggleReaction: vi.fn(async () => {}), edit: vi.fn(async () => {}), recall: vi.fn(async () => {}) }))

// jsdom 没有 showModal：补一个，行为和浏览器一样
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
  ['u3', { displayName: '陈晨', avatarUrl: null }],
])

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    seq: 5,
    updatedSeq: 5,
    senderId: 'u2',
    clientMsgId: 'x1',
    body: '周五下午三点评审',
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-07T09:45:00Z',
    systemEvent: null,
    ...patch,
  }) as Message

const conv = (patch: Partial<Conversation>): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: true,
  isDefault: false,
  lastSeq: 5,
  lastReadSeq: 5,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

const pin = (n: number, patch: Partial<PinnedMessage> = {}): PinnedMessage => ({
  messageId: `p${n}`,
  seq: n * 10,
  senderId: 'u2',
  excerpt: `第 ${n} 条置顶`,
  createdAt: '2026-12-07T09:00:00Z',
  pinnedBy: 'u1',
  ...patch,
})

/** 假的服务器：按「方法 路径」回答，记下所有请求 */
interface Call {
  method: string
  path: string
  body: unknown
}
function fakeServer(routes: Record<string, unknown | ((body: unknown) => Response | unknown)>) {
  const calls: Call[] = []
  document.cookie = 'XSRF-TOKEN=test'
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase()
      const body = init.body ? JSON.parse(init.body as string) : undefined
      calls.push({ method, path, body })
      const key = `${method} ${path}`
      // 以 * 结尾的路由按前缀匹配（查人的地址里 id 列表不固定）
      const wildcard = Object.keys(routes).find((k) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))
      const route = routes[key] ?? (wildcard ? routes[wildcard] : undefined)
      if (route === undefined) return new Response(null, { status: 204 })
      const answer = typeof route === 'function' ? route(body) : route
      if (answer instanceof Response) return answer
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }),
  )
  return calls
}
const failure = (status: number, code: string) =>
  new Response(JSON.stringify({ code }), { status, headers: { 'Content-Type': 'application/json' } })

function Where() {
  const loc = useLocation()
  return <span data-testid="where">{loc.pathname + loc.search}</span>
}

function setup(ui: React.ReactElement, prepare?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  prepare?.(client)
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/chat/c/c1']}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { client, ...view }
}

const item = (m: Message, canReply = true) => (
  <MessageItem message={m} grouped={false} members={members} active={false} onActivate={() => {}} canReply={canReply} />
)
const menuNames = () => screen.getAllByRole('menuitem').map((b) => b.textContent)
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: '更多' }))
const pick = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }))

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  stubViewport(false)
  releaseUnread('c1')
})
afterEach(() => vi.unstubAllGlobals())

describe('menu items for forward, pin and mark unread', () => {
  it('order: reply, copy, forward, pin, edit, delete (no mark unread on my own)', () => {
    fakeServer({})
    setup(item(message({ senderId: 'u1' })))
    openMenu()
    expect(menuNames()).toEqual(['回复', '复制', '转发', '多选', '置顶到聊天顶部', '编辑', '删除'])
  })

  it('mark unread is offered on others’ messages only', () => {
    fakeServer({})
    setup(item(message({ senderId: 'u2' })))
    openMenu()
    expect(menuNames()).toContain('标为未读')
    expect(menuNames()).not.toContain('编辑')
  })

  it('announcement-only members cannot reply or pin, but can still forward and mark unread', () => {
    fakeServer({})
    setup(item(message(), false))
    openMenu()
    expect(menuNames()).toEqual(['复制', '转发', '多选', '标为未读', '删除'])
  })

  it('an already pinned message offers unpin instead', () => {
    fakeServer({})
    setup(item(message({ id: 'p1' })), (c) => c.setQueryData(conversationKey('c1'), conv({ pinnedMessages: [pin(1)] })))
    openMenu()
    expect(menuNames()).toContain('取消置顶')
    expect(menuNames()).not.toContain('置顶到聊天顶部')
  })

  it('same items in the phone bottom sheet', () => {
    vi.useFakeTimers()
    try {
      stubViewport(true)
      fakeServer({})
      setup(item(message()))
      fireEvent.touchStart(document.querySelector('.msg-body')!, { touches: [{ clientX: 1, clientY: 1 }] })
      act(() => void vi.advanceTimersByTime(450))
      const sheet = screen.getByRole('dialog', { name: '消息操作' })
      expect(within(sheet).getAllByRole('menuitem').map((b) => b.textContent)).toEqual([
        '回复',
        '复制',
        '转发',
        '多选',
        '置顶到聊天顶部',
        '标为未读',
        '删除',
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('mark unread', () => {
  it('asks the server, holds auto-read until leaving, and says so', async () => {
    const calls = fakeServer({})
    setup(item(message()))
    openMenu()
    pick('标为未读')
    await waitFor(() => expect(calls.some((c) => c.path === '/api/conversations/c1/unread')).toBe(true))
    expect(calls.find((c) => c.path === '/api/conversations/c1/unread')).toMatchObject({ method: 'POST', body: { messageId: 'm1' } })
    expect(isUnreadHeld('c1')).toBe(true)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已标为未读'))
  })

  it('a failed request does not leave the hold behind', async () => {
    fakeServer({ 'POST /api/conversations/c1/unread': () => failure(404, 'message_not_found') })
    setup(item(message()))
    openMenu()
    pick('标为未读')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('这条消息不存在了'))
    expect(isUnreadHeld('c1')).toBe(false)
  })

  it('read.updated that moves backwards: the server value wins after a refetch (mark unread from another device)', async () => {
    const client = new QueryClient()
    client.setQueryDefaults(chatsKey, { queryFn: async () => [conv({ lastSeq: 5, lastReadSeq: 3, unreadCount: 2 })] })
    client.setQueryData(chatsKey, [conv({ lastSeq: 5, lastReadSeq: 5, unreadCount: 0 })])
    const watcher = new QueryObserver(client, { queryKey: chatsKey })
    const stop = watcher.subscribe(() => {})
    handle(client, 'u1', {
      type: 'read.updated',
      conversationId: 'c1',
      seq: null,
      occurredAt: '2026-12-07T10:00:00Z',
      data: { lastReadSeq: 3 },
    })
    await waitFor(() => expect(client.getQueryData<Conversation[]>(chatsKey)![0]).toMatchObject({ lastReadSeq: 3, unreadCount: 2 }))
    stop()
  })

  it('a stale echo (cached 10, echo 8) is not applied locally; the server value 10 stays', async () => {
    const client = new QueryClient()
    client.setQueryDefaults(chatsKey, { queryFn: async () => [conv({ lastSeq: 10, lastReadSeq: 10 })] })
    client.setQueryData(chatsKey, [conv({ lastSeq: 10, lastReadSeq: 10, unreadCount: 0 })])
    const stop = new QueryObserver(client, { queryKey: chatsKey }).subscribe(() => {})
    handle(client, 'u1', {
      type: 'read.updated',
      conversationId: 'c1',
      seq: null,
      occurredAt: '2026-12-07T10:00:00Z',
      data: { lastReadSeq: 8 },
    })
    // 马上看：本地没有退回去
    expect(client.getQueryData<Conversation[]>(chatsKey)![0]).toMatchObject({ lastReadSeq: 10, unreadCount: 0 })
    expect(client.getQueryState(chatsKey)!.isInvalidated).toBe(true)
    await waitFor(() => expect(client.getQueryState(chatsKey)!.fetchStatus).toBe('idle'))
    expect(client.getQueryData<Conversation[]>(chatsKey)![0].lastReadSeq).toBe(10)
    stop()
  })

  it('read.updated that moves forwards still just reads', () => {
    const client = new QueryClient()
    client.setQueryData(chatsKey, [conv({ lastSeq: 5, lastReadSeq: 2, unreadCount: 3 })])
    handle(client, 'u1', {
      type: 'read.updated',
      conversationId: 'c1',
      seq: null,
      occurredAt: '2026-12-07T10:00:00Z',
      data: { lastReadSeq: 5 },
    })
    const c = client.getQueryData<Conversation[]>(chatsKey)![0]
    expect([c.lastReadSeq, c.unreadCount]).toEqual([5, 0])
    expect(client.getQueryState(chatsKey)!.isInvalidated).toBe(false)
  })
})

describe('forward', () => {
  const channels = [
    conv({ id: 'ch1', teamId: 't1', type: 'channel', name: '设计', isPrivate: false }),
    conv({ id: 'ch2', teamId: 't1', type: 'channel', name: '公告', isPrivate: false, postPolicy: 'leaders' }),
  ]
  const chats = [conv({ id: 'c1' }), conv({ id: 'c2', type: 'dm', memberIds: ['u1', 'u3'] })]
  const routes = {
    'GET /api/chats': chats,
    'GET /api/teams': [{ id: 't1', name: '产品组', role: 'member', memberCount: 4 }],
    'GET /api/teams/t1/conversations': channels,
    'GET /api/users?ids=*': [
      { id: 'u1', displayName: 'Ana', email: 'a@k.example', avatarUrl: null, active: true },
      { id: 'u2', displayName: '王芳', email: 'w@k.example', avatarUrl: null, active: true },
      { id: 'u3', displayName: '陈晨', email: 'c@k.example', avatarUrl: null, active: true },
    ],
  }

  async function openDialog() {
    openMenu()
    pick('转发')
    return screen.findByRole('dialog', { name: '转发到…' })
  }

  it('lists my chats and channels, skips announcement-only channels I cannot post in, and can search', async () => {
    fakeServer(routes)
    setup(item(message()))
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('button', { name: /设计/ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /公告/ })).not.toBeInTheDocument()
    expect(within(dialog).getAllByRole('button', { name: /王芳|陈晨|Ana/ }).length).toBeGreaterThan(0)

    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: '设' } })
    expect(within(dialog).getByRole('button', { name: /设计/ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /陈晨/ })).not.toBeInTheDocument()
  })

  it('a leader can still forward into an announcement channel', async () => {
    fakeServer({ ...routes, 'GET /api/teams': [{ id: 't1', name: '产品组', role: 'admin', memberCount: 4 }] })
    setup(item(message()))
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('button', { name: /公告/ })).toBeInTheDocument()
  })

  it('picks several, sends once with the ids, shows a success note and closes', async () => {
    const calls = fakeServer({ ...routes, 'POST /api/messages/m1/forward': { messages: [] } })
    setup(item(message()))
    const dialog = await openDialog()
    fireEvent.click(await within(dialog).findByRole('button', { name: /设计/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: /陈晨/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '转发（2）' }))
    await waitFor(() => expect(calls.find((c) => c.path === '/api/messages/m1/forward')).toBeTruthy())
    expect(calls.find((c) => c.path === '/api/messages/m1/forward')!.body).toEqual({ conversationIds: ['ch1', 'c2'] })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '转发到…' })).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent('已转发到 2 个会话')
  })

  it('stops at ten', async () => {
    const many = Array.from({ length: 12 }, (_, i) => conv({ id: `x${i}`, teamId: 't1', type: 'channel', name: `频道${i}` }))
    fakeServer({ ...routes, 'GET /api/chats': [], 'GET /api/teams/t1/conversations': many })
    setup(item(message()))
    const dialog = await openDialog()
    await within(dialog).findByRole('button', { name: /频道0/ })
    for (let i = 0; i < 12; i++) fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(`频道${i}\\b`) }))
    expect(within(dialog).getByRole('button', { name: '转发（10）' })).toBeInTheDocument()
  })

  it('shows the server error and stays open', async () => {
    fakeServer({ ...routes, 'POST /api/messages/m1/forward': () => failure(409, 'recipient_inactive') })
    setup(item(message()))
    const dialog = await openDialog()
    fireEvent.click(await within(dialog).findByRole('button', { name: /设计/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: '转发（1）' }))
    expect(await within(dialog).findByText('对方的账号已停用，不能再发消息。')).toBeInTheDocument()
  })
})

describe('forwarded-from line and new system lines', () => {
  it('shows who a forwarded message came from', () => {
    fakeServer({})
    setup(item(message({ forwardedFrom: { senderId: 'u3', conversationId: 'cx' } })))
    expect(screen.getByText('转发自 陈晨')).toBeInTheDocument()
  })

  it('plain messages have no such line', () => {
    fakeServer({})
    setup(item(message()))
    expect(screen.queryByText(/转发自/)).not.toBeInTheDocument()
  })

  const system = (type: 'message_pinned' | 'message_unpinned', senderId: string) =>
    message({ id: 's1', senderId, body: '', systemEvent: { type, name: null, messageId: 'm1' } })

  it.each([
    ['zh', 'message_pinned', '王芳 置顶了一条消息'],
    ['zh', 'message_unpinned', '王芳 取消置顶了一条消息'],
    ['en', 'message_pinned', '王芳 pinned a message'],
    ['en', 'message_unpinned', '王芳 unpinned a message'],
  ] as const)('%s %s', async (lang, type, text) => {
    await i18n.changeLanguage(lang)
    fakeServer({})
    setup(item(system(type, 'u2')))
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})

describe('pin from the menu', () => {
  it('pins and refreshes the banner data', async () => {
    const calls = fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(1)] }) })
    const { client } = setup(item(message()))
    openMenu()
    pick('置顶到聊天顶部')
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/messages/m1/pin')).toBe(true))
    await waitFor(() => expect(client.getQueryState(conversationKey('c1'))?.isInvalidated ?? true).toBe(true))
  })

  it('unpin asks the server with DELETE', async () => {
    const calls = fakeServer({})
    setup(item(message({ id: 'p1' })), (c) => c.setQueryData(conversationKey('c1'), conv({ pinnedMessages: [pin(1)] })))
    openMenu()
    pick('取消置顶')
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/messages/p1/pin')).toBe(true))
  })

  it('with three pins already, clicking pin only shows the hint', async () => {
    const calls = fakeServer({})
    setup(item(message()), (c) => c.setQueryData(conversationKey('c1'), conv({ pinnedMessages: [pin(1), pin(2), pin(3)] })))
    openMenu()
    pick('置顶到聊天顶部')
    expect(screen.getByRole('status')).toHaveTextContent('最多置顶 3 条，先取消一条')
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('too_many_pins from the server shows the same hint', async () => {
    fakeServer({ 'PUT /api/messages/m1/pin': () => failure(409, 'too_many_pins') })
    setup(item(message()))
    openMenu()
    pick('置顶到聊天顶部')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('最多置顶 3 条，先取消一条'))
  })
})

describe('pinned banner', () => {
  const banner = () => <PinnedBanner conversationId="c1" members={members} />

  it('shows nothing without pins', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [] }) })
    setup(banner())
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: '置顶消息' })).not.toBeInTheDocument()
  })

  it('shows the newest pin, and clicking jumps to that message', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(2, { senderId: 'u3' }), pin(1)] }) })
    setup(banner())
    const jump = await screen.findByRole('button', { name: /陈晨：第 2 条置顶/ })
    expect(seenText(jump)).toContain('📌 陈晨：第 2 条置顶')
    fireEvent.click(jump)
    expect(screen.getByTestId('where')).toHaveTextContent('/chat/c/c1?m=p2&seq=20')
  })

  it('with several pins shows the count and expands to all of them', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(3), pin(2), pin(1)] }) })
    setup(banner())
    const more = await screen.findByRole('button', { name: '共 3 条' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: /第 1 条置顶/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('m=p1&seq=10')
    // 跳过去以后列表收起
    expect(more).toHaveAttribute('aria-expanded', 'false')
  })

  it('Esc closes the expanded list and returns focus; clicking elsewhere closes it too', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(3), pin(2), pin(1)] }) })
    setup(banner())
    const more = await screen.findByRole('button', { name: '共 3 条' })
    fireEvent.click(more)
    fireEvent.keyDown(screen.getByRole('button', { name: /第 1 条置顶/ }), { key: 'Escape' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveFocus()
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    fireEvent.pointerDown(document.body)
    expect(more).toHaveAttribute('aria-expanded', 'false')
  })

  it('follows conversation.pins events', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(1)] }) })
    const { client } = setup(banner())
    await screen.findByRole('button', { name: /第 1 条置顶/ })
    act(() =>
      handle(client, 'u1', {
        type: 'conversation.pins',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T10:00:00Z',
        data: { pinnedMessages: [pin(2), pin(1)] },
      }),
    )
    expect(await screen.findByRole('button', { name: /第 2 条置顶/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '共 2 条' })).toBeInTheDocument()
    act(() =>
      handle(client, 'u1', {
        type: 'conversation.pins',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T10:01:00Z',
        data: { pinnedMessages: [] },
      }),
    )
    await waitFor(() => expect(screen.queryByRole('region', { name: '置顶消息' })).not.toBeInTheDocument())
  })

  // 横幅上那一条（不是展开列表里的）
  const region = () => screen.getByRole('region', { name: '置顶消息' })
  const shown = () => region().querySelector('.pinned-banner-row .pinned-banner-main') as HTMLElement
  const bar = () => region().querySelector('.pinned-banner-bar')

  it('clicking the banner jumps to the pin it shows and keeps showing it; the next click moves to the next older pin, wrapping', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(3), pin(2), pin(1)] }) })
    setup(banner())
    await screen.findByRole('button', { name: /第 3 条置顶/ })
    const where = screen.getByTestId('where')
    // 还没点：显示最新的一条
    expect(seenText(shown())).toContain('第 3 条置顶')
    expect(shown()).toHaveTextContent('置顶 1/3')
    // 每点一下：跳到哪条，横幅就显示哪条（和高亮的消息对得上）
    const steps = [
      { text: '第 3 条置顶', position: '置顶 1/3', jumped: 'm=p3&seq=30' },
      { text: '第 2 条置顶', position: '置顶 2/3', jumped: 'm=p2&seq=20' },
      { text: '第 1 条置顶', position: '置顶 3/3', jumped: 'm=p1&seq=10' },
      { text: '第 3 条置顶', position: '置顶 1/3', jumped: 'm=p3&seq=30' },
      { text: '第 2 条置顶', position: '置顶 2/3', jumped: 'm=p2&seq=20' },
    ]
    for (const step of steps) {
      fireEvent.click(shown())
      expect(where).toHaveTextContent(step.jumped)
      expect(seenText(shown())).toContain(step.text)
      expect(shown()).toHaveTextContent(step.position)
    }
    // 竖条三段，亮的是现在横幅上这条（第 2 条）
    const segments = bar()!.children
    expect(bar()).toHaveAttribute('aria-hidden', 'true')
    expect(segments).toHaveLength(3)
    expect([...segments].map((s) => s.classList.contains('is-current'))).toEqual([false, true, false])
  })

  it('picking one from the list shows it on the banner; the next banner click goes to the one after it', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(3), pin(2), pin(1)] }) })
    setup(banner())
    fireEvent.click(await screen.findByRole('button', { name: '共 3 条' }))
    const list = region().querySelector('.pinned-banner-list') as HTMLElement
    fireEvent.click(within(list).getByRole('button', { name: /第 2 条置顶/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('m=p2&seq=20')
    expect(seenText(shown())).toContain('第 2 条置顶')
    expect(shown()).toHaveTextContent('置顶 2/3')
    fireEvent.click(shown())
    expect(screen.getByTestId('where')).toHaveTextContent('m=p1&seq=10')
    expect(seenText(shown())).toContain('第 1 条置顶')
    // 列表里点最后一条，再点横幅：回到最新的
    fireEvent.click(screen.getByRole('button', { name: '共 3 条' }))
    const again = region().querySelector('.pinned-banner-list') as HTMLElement
    fireEvent.click(within(again).getByRole('button', { name: /第 1 条置顶/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('m=p1&seq=10')
    expect(shown()).toHaveTextContent('置顶 3/3')
    fireEvent.click(shown())
    expect(screen.getByTestId('where')).toHaveTextContent('m=p3&seq=30')
    expect(shown()).toHaveTextContent('置顶 1/3')
  })

  it('a new pin from conversation.pins starts again at the newest', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(2), pin(1)] }) })
    const { client } = setup(banner())
    await screen.findByRole('button', { name: /第 2 条置顶/ })
    fireEvent.click(shown())
    fireEvent.click(shown())
    expect(seenText(shown())).toContain('第 1 条置顶')
    expect(shown()).toHaveTextContent('置顶 2/2')
    act(() =>
      handle(client, 'u1', {
        type: 'conversation.pins',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T10:00:00Z',
        data: { pinnedMessages: [pin(3), pin(2), pin(1)] },
      }),
    )
    await waitFor(() => expect(seenText(shown())).toContain('第 3 条置顶'))
    expect(shown()).toHaveTextContent('置顶 1/3')
  })

  it('a single pin shows no position and no bar, and keeps jumping to the same message', async () => {
    fakeServer({ 'GET /api/conversations/c1': conv({ pinnedMessages: [pin(1)] }) })
    setup(banner())
    await screen.findByRole('button', { name: /第 1 条置顶/ })
    expect(screen.queryByText(/置顶 1\/1/)).not.toBeInTheDocument()
    expect(bar()).toBeNull()
    fireEvent.click(shown())
    fireEvent.click(shown())
    expect(screen.getByTestId('where')).toHaveTextContent('m=p1&seq=10')
    expect(seenText(shown())).toContain('第 1 条置顶')
  })
})
