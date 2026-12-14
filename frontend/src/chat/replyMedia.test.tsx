import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Attachment, Message } from '../api/types'
import i18n from '../i18n'
import { seenText } from '../test/emojiText'
import { Composer } from './Composer'
import { MessageItem } from './MessageItem'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'

vi.mock('./sync', () => ({
  send: vi.fn(),
  toggleReaction: vi.fn(async () => {}),
  edit: vi.fn(async () => {}),
  recall: vi.fn(async () => {}),
}))

// 回复图片：引用里要看得出回复的是哪张（右边一个小图），只有图片时写「图片」

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])

const photo: Attachment = {
  id: 'f1', fileName: 'IMG_1.png', mimeType: 'image/png', size: 1000, width: 400, height: 800, image: true, thumbnail: true,
}
const doc: Attachment = {
  id: 'f2', fileName: '报价.pdf', mimeType: 'application/pdf', size: 1000, width: null, height: null, image: false, thumbnail: false,
}

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm2',
    conversationId: 'c1',
    seq: 2,
    updatedSeq: 2,
    senderId: 'u1',
    clientMsgId: 'x2',
    body: 'ok',
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-08T09:45:00Z',
    systemEvent: null,
    sticker: null,
    ...patch,
  }) as Message

function setup(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('replying to a photo', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
  })
  afterEach(() => {
    useReplyDraft.setState({ byConversation: {} })
    useMessageStore.setState({ byConversation: {} })
    vi.unstubAllGlobals()
  })

  it('shows the photo in the quote, from the server preview when the original is not loaded', () => {
    const reply = message({ replyToId: 'm1', replyTo: { id: 'm1', senderId: 'u2', body: '', deleted: false, attachment: photo } })
    setup(<MessageItem message={reply} grouped={false} members={members} active={false} onActivate={() => {}} />)
    expect(document.querySelector('.quote-thumb')?.getAttribute('src')).toBe('/api/files/f1/thumbnail')
    expect(seenText(document.querySelector('.quote-body'))).toBe('图片')
  })

  it('a file has no picture and is quoted by its name; a recalled photo shows nothing', () => {
    const reply = message({ replyToId: 'm1', replyTo: { id: 'm1', senderId: 'u2', body: '', deleted: false, attachment: doc } })
    const { unmount } = setup(<MessageItem message={reply} grouped={false} members={members} active={false} onActivate={() => {}} />)
    expect(document.querySelector('.quote-thumb')).toBeNull()
    expect(seenText(document.querySelector('.quote-body'))).toBe('报价.pdf')
    unmount()

    const gone = message({ replyToId: 'm1', replyTo: { id: 'm1', senderId: 'u2', body: '', deleted: true } })
    setup(<MessageItem message={gone} grouped={false} members={members} active={false} onActivate={() => {}} />)
    expect(document.querySelector('.quote-thumb')).toBeNull()
  })

  it('the bar above the input shows the photo being replied to', () => {
    const original = message({ id: 'm1', seq: 1, senderId: 'u2', body: '', attachments: [photo] })
    useReplyDraft.setState({ byConversation: { c1: original } })
    const conversation = {
      id: 'c1', teamId: null, type: 'dm', name: null, topic: null, isPrivate: true, isDefault: false, lastSeq: 1, lastReadSeq: 1,
      unreadCount: 0, mentionCount: 0, members: [], muted: false, lastMessage: null,
    } as never
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    expect(document.querySelector('.reply-bar-thumb')?.getAttribute('src')).toBe('/api/files/f1/thumbnail')
    expect(document.querySelector('.reply-bar-body')?.textContent).toBe('图片')
  })
})
