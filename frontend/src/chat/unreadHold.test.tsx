import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { chatsKey, markRead } from '../api/conversations'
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

  it('normally reads the conversation after a moment', async () => {
    show()
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3))
  })

  // 2026-12-18 起：打开会话就算读了，往上翻着看旧消息也一样（以前要滚到底）
  it('reads the conversation even when scrolled up', async () => {
    const { container } = show()
    const list = container.querySelector<HTMLElement>('.msg-scroll')!
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 3000 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 500 })
    Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => 0, set: () => {} })
    fireEvent.scroll(list)
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3))
  })

  it('stays unread while mounted after mark unread, and reads normally after leaving and coming back', async () => {
    holdUnread('c1')
    const first = show()
    await new Promise((r) => setTimeout(r, 700))
    expect(markRead).not.toHaveBeenCalled()
    // 离开会话（卸载）会放开；再进来照常算已读
    first.unmount()
    show()
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('c1', 3))
  })
})
