import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { conversationKey } from '../api/conversations'
import type { Conversation, Message, PinnedMessage } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { PinsTab } from './PinsTab'
import { hoverMessages } from '../test/messageTools'

vi.mock('./sync', () => ({ toggleReaction: vi.fn(async () => {}), edit: vi.fn(async () => {}), recall: vi.fn(async () => {}) }))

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
])

const message = (n: number, patch: Partial<Message> = {}): Message =>
  ({
    id: `p${n}`,
    conversationId: 'c1',
    seq: n * 10,
    updatedSeq: n * 10,
    senderId: 'u2',
    clientMsgId: `x${n}`,
    body: `第 ${n} 条完整的消息正文`,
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

const conv = (pins: PinnedMessage[]): Conversation =>
  ({
    id: 'c1',
    teamId: null,
    type: 'dm',
    name: null,
    topic: null,
    isPrivate: true,
    isDefault: false,
    lastSeq: 30,
    lastReadSeq: 30,
    unreadCount: 0,
    lastMessageAt: null,
    memberIds: ['u1', 'u2'],
    mentionCount: 0,
    pinned: false,
    pinPosition: null,
    recentPosition: null,
    notifyLevel: 'all',
    postPolicy: 'everyone',
    pinnedMessages: pins,
  }) as Conversation

const pin = (n: number): PinnedMessage => ({
  messageId: `p${n}`,
  seq: n * 10,
  senderId: 'u2',
  excerpt: `第 ${n} 条`,
  createdAt: '2026-12-07T09:45:00Z',
  pinnedBy: 'u1',
})

interface Call {
  method: string
  path: string
}
/** 假的服务器：按 seq 回答「它之前（含它）的一条」 */
function fakeServer(byBefore: Record<number, Message>) {
  const calls: Call[] = []
  document.cookie = 'XSRF-TOKEN=test'
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase()
      calls.push({ method, path })
      const before = /\/messages\?before=(\d+)&limit=1$/.exec(path)
      if (method === 'GET' && before) {
        const m = byBefore[Number(before[1])]
        return new Response(JSON.stringify({ messages: m ? [m] : [], hasMore: true, syncSeq: 30 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(null, { status: 204 })
    }),
  )
  return calls
}

function Where() {
  const loc = useLocation()
  return <span data-testid="where">{loc.pathname + loc.search}</span>
}

function setup(pins: PinnedMessage[], canPin = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  client.setQueryData(conversationKey('c1'), conv(pins))
  const c = conv(pins)
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/chat/c/c1?tab=pins']}>
        <PinsTab conversation={c} members={members} canPin={canPin} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  stubViewport(false)
  useMessageStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('pinned tab', () => {
  it('shows each pinned message in full, oldest first', async () => {
    fakeServer({ 11: message(1), 21: message(2, { createdAt: '2026-12-08T09:00:00Z' }) })
    // 横幅的顺序是最新置顶的在前；分页里按发出的先后
    setup([pin(2), pin(1)])
    expect(await screen.findByText('第 1 条完整的消息正文')).toBeInTheDocument()
    expect(await screen.findByText('第 2 条完整的消息正文')).toBeInTheDocument()
    const bodies = screen.getAllByText(/条完整的消息正文/).map((e) => e.textContent)
    expect(bodies).toEqual(['第 1 条完整的消息正文', '第 2 条完整的消息正文'])
  })

  it('same sender on the same day shows the name only once, like the chat', async () => {
    fakeServer({ 11: message(1), 21: message(2) })
    setup([pin(1), pin(2)])
    await screen.findByText('第 2 条完整的消息正文')
    expect(document.querySelectorAll('.msg.is-grouped')).toHaveLength(1)
  })

  it('uses the message already in the chat list without asking the server', async () => {
    const calls = fakeServer({})
    useMessageStore.getState().merge('c1', [message(1, { body: '列表里已经有的' })], { loaded: true })
    setup([pin(1)])
    expect(screen.getByText('列表里已经有的')).toBeInTheDocument()
    expect(calls.some((c) => c.path.includes('/messages?'))).toBe(false)
  })

  it('unpins one message from its menu, like Telegram', async () => {
    const calls = fakeServer({ 11: message(1), 21: message(2) })
    setup([pin(1), pin(2)])
    await screen.findByText('第 1 条完整的消息正文')
    const entry = screen.getByText('第 1 条完整的消息正文').closest('.pin-entry') as HTMLElement
    hoverMessages(entry)
    fireEvent.click(within(entry).getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '取消置顶' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/messages/p1/pin')).toBe(true))
  })

  it('with one pin the bar at the bottom unpins it right away', async () => {
    const calls = fakeServer({ 11: message(1) })
    const client = setup([pin(1)])
    fireEvent.click(screen.getByRole('button', { name: '取消置顶' }))
    // 先从缓存里拿掉，页面马上变空
    expect(await screen.findByText('还没有置顶的消息。在消息的菜单里选「置顶」')).toBeInTheDocument()
    expect(client.getQueryData<Conversation>(conversationKey('c1'))?.pinnedMessages).toEqual([])
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/messages/p1/pin')).toBe(true))
  })

  it('unpins all after confirming', async () => {
    const calls = fakeServer({ 11: message(1), 21: message(2) })
    setup([pin(1), pin(2)])
    fireEvent.click(screen.getByRole('button', { name: '取消全部 2 条置顶' }))
    const dialog = screen.getByRole('dialog', { name: '取消全部 2 条置顶？' })
    fireEvent.click(within(dialog).getByRole('button', { name: '全部取消' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path).sort()).toEqual([
      '/api/messages/p1/pin',
      '/api/messages/p2/pin',
    ]))
    expect(screen.getByText('还没有置顶的消息。在消息的菜单里选「置顶」')).toBeInTheDocument()
  })

  it('jumps back to the message in the chat', async () => {
    fakeServer({ 11: message(1) })
    setup([pin(1)])
    fireEvent.click(await screen.findByRole('button', { name: '跳到这条消息' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/chat/c/c1?m=p1&seq=10')
  })

  it('members who cannot post get no unpin bar', async () => {
    fakeServer({ 11: message(1), 21: message(2) })
    setup([pin(1), pin(2)], false)
    await screen.findByText('第 1 条完整的消息正文')
    expect(screen.queryByRole('button', { name: /取消/ })).not.toBeInTheDocument()
  })
})
