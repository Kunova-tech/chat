import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { activityCountKey, markConversationActivityRead } from '../api/activity'
import { chatsKey } from '../api/conversations'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { MessageList } from './MessageList'
import { useMessageStore } from './messageStore'

// 别人给我旧消息点了表情：会话没有新消息、读到的位置不动，但看了会话，动态里的「回应」也要算读了
vi.mock('../api/activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/activity')>()),
  markConversationActivityRead: vi.fn(async () => {}),
}))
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
    senderId: 'u1',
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

// 全都读过了
const conversation = (): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: true,
  isDefault: false,
  lastSeq: 2,
  lastReadSeq: 2,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
})

function show(activityUnread: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(meKey, me)
  client.setQueryData(chatsKey, [conversation()])
  client.setQueryData(activityCountKey, { count: activityUnread })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={conversation()} title="王芳" members={members} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

describe('reactions in activity are read when the conversation is viewed', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    useMessageStore.getState().reset()
    useMessageStore.getState().merge('c1', [message(1), message(2)], { loaded: true, hasOlder: false, syncSeq: 2 })
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })
  afterEach(() => vi.restoreAllMocks())

  it('tells the server when activity has unread items, again when a new one arrives', async () => {
    const client = show(1)
    await waitFor(() => expect(markConversationActivityRead).toHaveBeenCalledWith('c1'))
    expect(markConversationActivityRead).toHaveBeenCalledTimes(1)
    // 看着的时候又有人点了表情：未读数变了，再发一次
    client.setQueryData(activityCountKey, { count: 2 })
    await waitFor(() => expect(markConversationActivityRead).toHaveBeenCalledTimes(2))
  })

  it('sends nothing when activity has no unread items', async () => {
    show(0)
    await new Promise((r) => setTimeout(r, 500))
    expect(markConversationActivityRead).not.toHaveBeenCalled()
  })
})
