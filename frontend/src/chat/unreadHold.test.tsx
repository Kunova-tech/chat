import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { ApiError } from '../api/client'
import { chatsKey, markRead, myPresenceKey, type PresenceChoice } from '../api/conversations'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { MessageList } from './MessageList'
import { useMessageStore } from './messageStore'
import { holdUnread, releaseUnread } from './unreadHold'

vi.mock('../api/conversations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/conversations')>()),
  markRead: vi.fn(async () => {}),
}))
vi.mock('./sync', () => ({
  loadLatest: vi.fn(async () => {}),
  catchUp: vi.fn(async () => {}),
  openConversation: vi.fn(async () => {}),
  loadOlder: vi.fn(async () => {}),
  trimOlder: vi.fn(),
  retry: vi.fn(),
  toggleReaction: vi.fn(),
  edit: vi.fn(),
  recall: vi.fn(),
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])

const message = (seq: number): Message =>
  ({
    id: `m${seq}`,
    conversationId: 'c1',
    seq,
    updatedSeq: seq,
    senderId: 'u2',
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
  }) as Message

// 标为未读之后：读到的位置退回 2，还有 1 条未读
const conversation = (): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: true,
  isDefault: false,
  lastSeq: 3,
  lastReadSeq: 2,
  unreadCount: 1,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
})

/** 早就读完了，但是显示为离线时读的 */
function showHidden(choice: PresenceChoice) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(meKey, me)
  client.setQueryData(myPresenceKey, choice)
  const c = { ...conversation(), lastReadSeq: 3, unreadCount: 0, readHidden: true }
  client.setQueryData(chatsKey, [c])
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={c} title="王芳" members={members} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  client.setQueryData(chatsKey, [conversation()])
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={conversation()} title="王芳" members={members} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('mark unread hold in MessageList', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    useMessageStore.getState().reset()
    useMessageStore.getState().merge('c1', [message(1), message(2), message(3)], { loaded: true, hasOlder: false, syncSeq: 3 })
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })
  afterEach(() => {
    releaseUnread('c1')
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('tells the others about hidden reads when opened again while not appearing offline', async () => {
    showHidden('auto')
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3, false, false))
  })

  it('keeps hidden reads hidden while the same chat stays open after switching back', async () => {
    const client = showHidden('offline')
    await act(async () => {
      client.setQueryData(myPresenceKey, 'auto')
      await new Promise((done) => setTimeout(done, 500))
    })
    expect(markRead).not.toHaveBeenCalled()
  })

  it('normally reads the conversation after a moment', async () => {
    show()
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3, false, false))
  })

  // 以前没报上就算了：对方一直看不到「已读」，直到我再打开一次
  it('reports again when the first try fails', async () => {
    vi.mocked(markRead).mockRejectedValueOnce(new ApiError(0, 'network'))
    const view = show()
    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(1))
    // 看过就离开了也一样
    view.unmount()
    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(2), { timeout: 4_000 })
    // 第二次带着「晚报」的记号：这中间在别处标成未读了，服务器就不往前推
    expect(vi.mocked(markRead).mock.calls).toEqual([
      ['c1', 3, false, false],
      ['c1', 3, true, false],
    ])
  })

  // 2026-12-18 起：打开会话就算读了，往上翻着看旧消息也一样（以前要滚到底）
  it('reads the conversation even when scrolled up', async () => {
    const { container } = show()
    const list = container.querySelector<HTMLElement>('.msg-scroll')!
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 3000 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => 0, set: () => {} })
    fireEvent.scroll(list)
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3, false, false))
  })

  it('stays unread while mounted after mark unread, and reads normally after leaving and coming back', async () => {
    holdUnread('c1')
    const first = show()
    await new Promise((r) => setTimeout(r, 700))
    expect(markRead).not.toHaveBeenCalled()
    // 离开会话（卸载）会放开；再进来照常算已读
    first.unmount()
    show()
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3, false, false))
  })
})
