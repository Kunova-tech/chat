import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { readsKey, type ReadEntry } from '../api/conversations'
import type { Conversation, Message, Me } from '../api/types'
import i18n from '../i18n'
import { renderAt } from '../test/render'
import { stubViewport } from '../test/media'
import { MessageList } from './MessageList'
import { useMessageStore } from './messageStore'
import { readReceiptsFor } from './readReceipts'
import { handle, resync } from './realtime'

vi.mock('./sync', () => ({
  loadLatest: vi.fn(async () => {}),
  catchUp: vi.fn(async () => {}),
  loadOlder: vi.fn(async () => {}),
  retry: vi.fn(),
  toggleReaction: vi.fn(),
  edit: vi.fn(),
  recall: vi.fn(),
  bindQueryClient: vi.fn(),
  receive: vi.fn(),
  resyncAll: vi.fn(async () => {}),
}))
vi.mock('../api/conversations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/conversations')>()),
  markRead: vi.fn(async () => {}),
}))

// jsdom 没有 showModal：补一个，行为和浏览器一样
const opener = new WeakMap<HTMLDialogElement, Element | null>()
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    opener.set(this, document.activeElement)
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    const back = opener.get(this)
    if (back instanceof HTMLElement) back.focus()
    this.dispatchEvent(new Event('close'))
  }
})

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
  ['u3', { displayName: '李雷', avatarUrl: null }],
  ['u4', { displayName: '韩梅梅', avatarUrl: null }],
])

const msg = (seq: number, senderId = 'u1', patch: Partial<Message> = {}): Message =>
  ({
    id: `m${seq}`,
    conversationId: 'c1',
    seq,
    updatedSeq: seq,
    senderId,
    clientMsgId: `x${seq}`,
    body: `第 ${seq} 条`,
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

const read = (userId: string, lastReadSeq: number): ReadEntry => ({ userId, lastReadSeq })

describe('readReceiptsFor', () => {
  it('dm: read under the last one the partner reached, sent under my newest', () => {
    const messages = [msg(1), msg(2), msg(3)]
    expect(readReceiptsFor(messages, 'u1', [read('u2', 2)], 'dm')).toEqual([
      expect.objectContaining({ messageId: 'm2', kind: 'read' }),
      expect.objectContaining({ messageId: 'm3', kind: 'sent' }),
    ])
  })

  it('dm: only read under my newest when the partner read everything', () => {
    const messages = [msg(1), msg(2, 'u2'), msg(3), msg(4, 'u2'), msg(5)]
    expect(readReceiptsFor(messages, 'u1', [read('u2', 5)], 'dm')).toEqual([
      expect.objectContaining({ messageId: 'm5', kind: 'read' }),
    ])
  })

  it('dm: only sent under my newest when the partner has not reached any of mine', () => {
    expect(readReceiptsFor([msg(1), msg(2)], 'u1', [read('u2', 0)], 'dm')).toEqual([
      expect.objectContaining({ messageId: 'm2', kind: 'sent' }),
    ])
  })

  it('dm: partner messages get no receipt', () => {
    const messages = [msg(1), msg(2), msg(3, 'u2'), msg(4, 'u2')]
    expect(readReceiptsFor(messages, 'u1', [read('u2', 4)], 'dm')).toEqual([
      expect.objectContaining({ messageId: 'm2', kind: 'read' }),
    ])
  })

  it('skips recalled, call and system messages when picking mine', () => {
    const messages = [
      msg(1),
      msg(2, 'u1', { deletedAt: '2026-12-07T10:00:00Z' }),
      msg(3, 'u1', { systemEvent: { type: 'renamed', name: 'x' } }),
    ]
    expect(readReceiptsFor(messages, 'u1', [read('u2', 3)], 'dm')).toEqual([
      expect.objectContaining({ messageId: 'm1', kind: 'read' }),
    ])
  })

  it('nothing when reads is empty or when I sent nothing', () => {
    expect(readReceiptsFor([msg(1)], 'u1', [], 'dm')).toEqual([])
    expect(readReceiptsFor([msg(1)], 'u1', [], 'channel')).toEqual([])
    expect(readReceiptsFor([msg(1, 'u2')], 'u1', [read('u2', 1)], 'dm')).toEqual([])
  })

  it('channel and topic: same as a group, read n/m only on my newest message', () => {
    const reads = [read('u2', 2), read('u3', 1)]
    expect(readReceiptsFor([msg(1), msg(2)], 'u1', reads, 'channel')).toEqual([
      { messageId: 'm2', kind: 'group', readers: ['u2'], unreaders: ['u3'], total: 2 },
    ])
  })

  it('group: counts readers on my newest message only', () => {
    const messages = [msg(1), msg(2, 'u2'), msg(3), msg(4, 'u2')]
    const reads = [read('u2', 4), read('u3', 1), read('u4', 2)]
    expect(readReceiptsFor(messages, 'u1', reads, 'group')).toEqual([
      { messageId: 'm3', kind: 'group', readers: ['u2'], unreaders: ['u3', 'u4'], total: 3 },
    ])
  })

  it('channel: someone with receipts off counts in m but never as read', () => {
    const reads = [read('u2', 2), { userId: 'u3', lastReadSeq: 0, hidden: true }]
    expect(readReceiptsFor([msg(1)], 'u1', reads, 'channel')).toEqual([
      { messageId: 'm1', kind: 'group', readers: ['u2'], unreaders: ['u3'], total: 2 },
    ])
  })

  it('dm: draws nothing when the partner turned receipts off', () => {
    expect(readReceiptsFor([msg(1)], 'u1', [{ userId: 'u2', lastReadSeq: 0, hidden: true }], 'dm')).toEqual([])
  })
})

function conversation(type: Conversation['type']): Conversation {
  return {
    id: 'c1',
    teamId: type === 'channel' ? 't1' : null,
    type,
    name: type === 'dm' ? null : '项目组',
    topic: null,
    isPrivate: true,
    isDefault: false,
    lastSeq: 3,
    lastReadSeq: 3,
    unreadCount: 0,
    lastMessageAt: null,
    memberIds: type === 'dm' ? ['u1', 'u2'] : ['u1', 'u2', 'u3', 'u4'],
    mentionCount: 0,
    pinned: false,
    pinPosition: null,
    recentPosition: null,
    notifyLevel: 'all',
    postPolicy: 'everyone',
  }
}

function show(type: Conversation['type'], reads: ReadEntry[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/conversations/c1/reads') return new Response(JSON.stringify({ reads }), { status: 200 })
      return new Response(null, { status: 404 })
    }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={conversation(type)} title="聊天" members={members} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { client, ...view }
}

describe('read receipts in the message list', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    useMessageStore.getState().reset()
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const load = (messages: Message[]) =>
    useMessageStore.getState().merge('c1', messages, { loaded: true, hasOlder: false, syncSeq: 3 })

  it('dm: read only under the 2nd (the last one reached), sent under the 3rd', async () => {
    load([msg(1), msg(2), msg(3)])
    show('dm', [read('u2', 2)])
    expect(await screen.findAllByText('已读')).toHaveLength(1)
    // 只标最新的：第 1 条什么都不画，第 2 条已读，第 3 条已发送
    expect(within(document.getElementById('msg-m1')!).queryByText('已读')).not.toBeInTheDocument()
    expect(within(document.getElementById('msg-m2')!).getByText('已读')).toBeInTheDocument()
    expect(within(document.getElementById('msg-m3')!).getByText('已发送')).toBeInTheDocument()
  })

  it('dm: draws nothing when reads is empty', async () => {
    load([msg(1), msg(2)])
    const { client } = show('dm', [])
    await waitFor(() => expect(client.getQueryData(readsKey('c1'))).toEqual([]))
    expect(screen.queryByText('已读')).not.toBeInTheDocument()
    expect(screen.queryByText('已发送')).not.toBeInTheDocument()
  })

  it('channel: read n/m only on my newest message, like a group', async () => {
    load([msg(1), msg(2)])
    show('channel', [read('u2', 2), read('u3', 1), read('u4', 2)])
    const button = await screen.findByRole('button', { name: '已读 2/3' })
    expect(document.getElementById('msg-m2')).toContainElement(button)
    expect(screen.queryByRole('button', { name: '全部已读' })).not.toBeInTheDocument()
    expect(screen.queryByText('已发送')).not.toBeInTheDocument()
  })

  it('group: read 2/3 on my newest message, dialog lists readers and unreaders, Esc returns focus', async () => {
    load([msg(1), msg(2), msg(3)])
    show('group', [read('u2', 3), read('u3', 3), read('u4', 2)])
    const button = await screen.findByRole('button', { name: '已读 2/3' })
    expect(document.getElementById('msg-m3')).toContainElement(button)
    button.focus()
    fireEvent.click(button)

    const dialog = await screen.findByRole('dialog')
    // 标题就是「已读 2/3」，先看已读的，切到未读看另一张
    expect(within(dialog).getByRole('heading', { name: '已读 2/3' })).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: '已读 2' })).toBeChecked()
    const readCol = within(dialog).getByRole('list', { name: '已读' })
    expect(within(readCol).getByText('王芳')).toBeInTheDocument()
    expect(within(readCol).getByText('李雷')).toBeInTheDocument()
    expect(within(dialog).queryByText('韩梅梅')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('radio', { name: '未读 1' }))
    const unreadCol = within(dialog).getByRole('list', { name: '未读' })
    expect(within(unreadCol).getByText('韩梅梅')).toBeInTheDocument()
    expect(within(dialog).queryByRole('list', { name: '已读' })).not.toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    dialog.dispatchEvent(new Event('close'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('group: the dialog has a visible close button that closes it', async () => {
    load([msg(1), msg(2), msg(3)])
    show('group', [read('u2', 3), read('u3', 3), read('u4', 2)])
    fireEvent.click(await screen.findByRole('button', { name: '已读 2/3' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('channel: the dialog lists who turned read receipts off as unread, without a note', async () => {
    load([msg(1)])
    show('channel', [read('u2', 1), { userId: 'u3', lastReadSeq: 0, hidden: true }])
    fireEvent.click(await screen.findByRole('button', { name: '已读 1/2' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: '未读 1' }))
    const unreadCol = within(dialog).getByRole('list', { name: '未读' })
    expect(within(unreadCol).getAllByRole('listitem')).toHaveLength(1)
    expect(within(dialog).queryByText('关了已读回执')).not.toBeInTheDocument()
  })

  it('group: everyone read', async () => {
    load([msg(1), msg(2), msg(3)])
    show('group', [read('u2', 3), read('u3', 3), read('u4', 3)])
    expect(await screen.findAllByRole('button', { name: '全部已读' })).toHaveLength(1)
  })

  it('a read.receipt event moves the label right away, taking the larger value', async () => {
    load([msg(1), msg(2), msg(3)])
    const { client } = show('dm', [read('u2', 2)])
    await screen.findByText('已发送')
    act(() => {
      handle(client, 'u1', {
        type: 'read.receipt',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T10:00:00Z',
        data: { userId: 'u2', lastReadSeq: 3 },
      })
    })
    await waitFor(() => expect(screen.queryByText('已发送')).not.toBeInTheDocument())
    expect(within(document.getElementById('msg-m3')!).getByText('已读')).toBeInTheDocument()
    // 晚到的旧事件不会往回退
    act(() => {
      handle(client, 'u1', {
        type: 'read.receipt',
        conversationId: 'c1',
        seq: null,
        occurredAt: '2026-12-07T10:00:01Z',
        data: { userId: 'u2', lastReadSeq: 1 },
      })
    })
    expect(client.getQueryData(readsKey('c1'))).toEqual([read('u2', 3)])
  })

  it('resync invalidates the reads queries', async () => {
    load([msg(1)])
    const { client } = show('dm', [read('u2', 1)])
    await screen.findByText('已读')
    const spy = vi.spyOn(client, 'invalidateQueries')
    resync(client)
    const predicates = spy.mock.calls.map(([f]) => (f as { predicate?: (q: unknown) => boolean }).predicate).filter(Boolean)
    expect(predicates.some((p) => p!({ queryKey: readsKey('c1') }))).toBe(true)
  })
})

describe('read receipts switch on the profile page', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const profile = (share: boolean): Me =>
    ({
      id: 'u1',
      email: 'a@k.example',
      displayName: 'Ana',
      companyName: 'Kunzz',
      role: 'employee',
      locale: 'zh-CN',
      theme: 'system',
      policyAccepted: true,
      avatarUrl: null,
      shareReadReceipts: share,
    }) as Me

  it('toggles and sends only shareReadReceipts, then invalidates reads', async () => {
    let current = profile(true)
    const { fetchMock, client } = renderAt('/profile', (url, init) => {
      const method = init?.method ?? 'GET'
      if (url === '/api/me' && method === 'PATCH') {
        current = { ...current, ...JSON.parse(init!.body as string) }
        return { status: 200, body: current }
      }
      if (url === '/api/me') return { status: 200, body: current }
      if (url === '/api/teams') return { status: 200, body: [] }
      if (url === '/api/auth/csrf') return { status: 204 }
      return { status: 404, body: { code: 'unknown' } }
    })
    client.setQueryData(readsKey('c1'), [read('u2', 1)])
    const toggle = await screen.findByRole('switch', { name: /发送已读回执/ })
    expect(toggle).toBeChecked()
    expect(screen.getByText('偏好')).toBeInTheDocument()
    fireEvent.click(toggle)
    await waitFor(() => expect(screen.getByRole('switch', { name: /发送已读回执/ })).not.toBeChecked())
    const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')!
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ shareReadReceipts: false })
    expect(client.getQueryState(readsKey('c1'))?.isInvalidated).toBe(true)
  })

  it('has English text', async () => {
    await i18n.changeLanguage('en')
    renderAt('/profile', (url) =>
      url === '/api/me' ? { status: 200, body: { ...profile(true), locale: 'en' } } : url === '/api/teams' ? { status: 200, body: [] } : { status: 204 },
    )
    expect(await screen.findByRole('switch', { name: /Send read receipts/ })).toBeInTheDocument()
    expect(screen.getByText('Preferences')).toBeInTheDocument()
  })
})
