import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'

vi.mock('./sync', () => ({ send: vi.fn(), edit: vi.fn(async () => {}) }))

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1', conversationId: 'c1', seq: 1, updatedSeq: 1, senderId: 'u2', clientMsgId: 'x1', body: '明天开会吗',
    replyToId: null, replyTo: null, mentionIds: [], mentionsAll: false, reactions: [], attachments: [],
    editedAt: null, deletedAt: null, createdAt: '2026-12-08T12:22:00Z', systemEvent: null, ...patch,
  }) as Message

// 模块一加载就从本机读回复草稿：每次重新加载一遍，模拟刷新页面
const reload = async () => {
  vi.resetModules()
  return import('./replyDraft')
}

describe('reply drafts across a reload', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('still knows which message was being replied to', async () => {
    const before = await reload()
    before.keepReplyDraftsFor('u1')
    before.useReplyDraft.getState().set('c1', message())

    const after = await reload()
    after.keepReplyDraftsFor('u1')
    expect(after.useReplyDraft.getState().byConversation.c1?.id).toBe('m1')
  })

  it('a sent or cancelled reply does not come back', async () => {
    const before = await reload()
    before.keepReplyDraftsFor('u1')
    before.useReplyDraft.getState().set('c1', message())
    before.useReplyDraft.getState().set('c1', undefined)
    expect((await reload()).useReplyDraft.getState().byConversation.c1).toBeUndefined()
  })

  it('someone else signing in, or signing out, clears them', async () => {
    const before = await reload()
    before.keepReplyDraftsFor('u1')
    before.useReplyDraft.getState().set('c1', message())

    const other = await reload()
    other.keepReplyDraftsFor('u2')
    expect(other.useReplyDraft.getState().byConversation).toEqual({})

    other.useReplyDraft.getState().set('c1', message())
    other.forgetReplyDrafts()
    expect((await reload()).useReplyDraft.getState().byConversation).toEqual({})
  })
})

describe('the reply bar above the composer', () => {
  const members: MemberMap = new Map([
    ['u1', { displayName: 'Ana', avatarUrl: null }],
    ['u2', { displayName: '王芳', avatarUrl: null }],
  ])
  const conversation = { id: 'c1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

  function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(meKey, { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' })
    return render(
      <QueryClientProvider client={client}>
        <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
      </QueryClientProvider>,
    )
  }

  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    useMessageStore.getState().reset()
    useReplyDraft.setState({ byConversation: { c1: message() } })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows the message as it is now, not as it was when 回复 was clicked', () => {
    useMessageStore.getState().merge('c1', [message({ body: '明天下午开会吗', updatedSeq: 2, editedAt: '2026-12-08T12:30:00Z' })])
    setup()
    expect(screen.getByText('回复 王芳')).toBeInTheDocument()
    expect(screen.getByText('明天下午开会吗')).toBeInTheDocument()
  })

  it('goes away when that message is deleted', () => {
    useMessageStore.getState().merge('c1', [message()])
    setup()
    expect(screen.getByText('回复 王芳')).toBeInTheDocument()
    act(() => useMessageStore.getState().merge('c1', [message({ updatedSeq: 3, deletedAt: '2026-12-08T12:40:00Z' })]))
    expect(screen.queryByText('回复 王芳')).not.toBeInTheDocument()
    expect(useReplyDraft.getState().byConversation.c1).toBeUndefined()
  })
})
