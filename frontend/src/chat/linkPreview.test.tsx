import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Outgoing } from '../api/conversations'
import type { Conversation, LinkPreview, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { useAttachmentDrafts } from './attachmentDrafts'
import { googleKind } from './googleFile'
import { forgetLinkPreviews } from './linkPreviewDraft'
import { useMessageStore } from './messageStore'
import type { MemberMap } from './names'
import { textDrafts } from './textDrafts'

// 发链接时的卡片：输入框上面先显示预览，点 × 这条就不带卡片；气泡里大图铺满、小图在左边、没图只有字

const video: LinkPreview = {
  url: 'https://youtu.be/8xq2Lk', title: 'Roadmap 2027', description: 'One hour, three themes', siteName: 'YouTube',
  image: { url: '/api/link-previews/images/i1', width: 720, height: 405 },
}
const logo: LinkPreview = {
  url: 'https://github.com/kunzz/chat', title: 'kunzz/chat', description: 'Team chat', siteName: 'GitHub',
  image: { url: '/api/link-previews/images/i2', width: 200, height: 200 },
}
const textOnly: LinkPreview = { url: 'https://www.gov.my/holidays', title: 'Public holidays', description: null, siteName: null, image: null }

const sheet: LinkPreview = {
  url: 'https://docs.google.com/spreadsheets/d/1Bx/edit?gid=0#gid=0', title: 'Q1 sales', description: null, siteName: 'Google Docs',
  image: { url: '/api/link-previews/images/i3', width: 720, height: 378 },
}
const lockedDoc: LinkPreview = {
  url: 'https://docs.google.com/document/u/1/d/1Qe/edit', title: null, description: null, siteName: null, image: null,
}

const lookups = vi.hoisted(() => new Map<string, LinkPreview | null>())
const posts = vi.hoisted(() => [] as { message: Outgoing; reject: (e: unknown) => void }[])
const listed = vi.hoisted(() => ({ messages: [] as unknown[] }))
vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  fetchMessages: vi.fn(async () => ({ messages: listed.messages, hasMore: false, syncSeq: 9, clearedSeq: 0 })),
  markRead: vi.fn(async () => {}),
  useReads: () => ({ data: [] }),
  fetchLinkPreview: vi.fn(async (url: string) => lookups.get(url) ?? null),
  sendMessage: vi.fn((_c: string, _id: string, message: Outgoing) => new Promise<Message>((_resolve, reject) => {
    posts.push({ message, reject })
  })),
}))

const { Composer } = await import('./Composer')
const { MessageList } = await import('./MessageList')

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'en', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: 'Wang', avatarUrl: null }],
])
const conversation = {
  id: 'c1', teamId: null, type: 'dm', name: null, topic: null, isPrivate: true, isDefault: false, lastSeq: 0, lastReadSeq: 0,
  unreadCount: 0, lastMessageAt: null, memberIds: ['u1', 'u2'], mentionCount: 0, pinned: false, pinPosition: null,
  recentPosition: null, notifyLevel: 'all', postPolicy: 'everyone',
} as unknown as Conversation

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={conversation} title="c1" members={members} />
        <Composer conversation={conversation} members={members} placeholder="Message c1" autoFocus={false} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const box = () => screen.getByRole('combobox', { name: 'Message c1' })
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const send = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await vi.waitFor(() => expect(posts.length).toBeGreaterThan(0))
}

let seq = 0
const message = (body: string, linkPreview: LinkPreview | null, senderId = 'u2') => {
  seq++
  return {
    id: `m${seq}`, conversationId: 'c1', seq, updatedSeq: seq, senderId, clientMsgId: `x${seq}`, body, replyToId: null, replyTo: null,
    mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null,
    createdAt: '2026-12-17T08:00:00Z', systemEvent: null, linkPreview,
  }
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  stubViewport(false)
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
  useMessageStore.getState().reset()
  textDrafts.clear()
  forgetLinkPreviews()
  lookups.clear()
  posts.length = 0
  listed.messages = []
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  useMessageStore.getState().reset()
  await act(async () => posts.forEach((p) => p.reject(new Error('test over'))))
})

describe('link preview in the composer', () => {
  it('shows the card above the box and sends with it', async () => {
    lookups.set(video.url, video)
    setup()
    type(`for Friday ${video.url}`)
    expect(await screen.findByText('Roadmap 2027')).toBeInTheDocument()
    expect(screen.getByText('youtu.be')).toBeInTheDocument()
    await send()
    expect(posts).toHaveLength(1)
    expect(posts[0].message.linkPreview).toBeUndefined()
    // 发出去了，输入框上面的预览也没了
    expect(document.querySelector('.composer-link')).toBeNull()
  })

  it('sends without a card after × and shows the next link that has one', async () => {
    lookups.set(logo.url, logo)
    setup()
    type(`https://nothing.example/a and ${logo.url}`)
    expect(await screen.findByText('kunzz/chat')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove link preview' }))
    expect(screen.queryByText('kunzz/chat')).toBeNull()
    await send()
    expect(posts[0].message.linkPreview).toBe(false)
  })

  it('shows nothing when no link has a preview', async () => {
    setup()
    type('see https://nothing.example/b')
    await act(() => new Promise((r) => setTimeout(r, 400)))
    expect(document.querySelector('.composer-link')).toBeNull()
  })
})

describe('Google files', () => {
  it('knows sheets, docs and slides from other addresses', () => {
    expect(googleKind(sheet.url)).toBe('sheet')
    expect(googleKind(lockedDoc.url)).toBe('doc')
    expect(googleKind('https://docs.google.com/a/kunzz.test/presentation/d/1Zk')).toBe('slide')
    for (const url of ['https://docs.google.com/spreadsheets/u/0/', 'https://docs.google.com/forms/d/e/1/viewform',
      'https://docs.google.com.evil.test/document/d/1/edit', 'not a url']) expect(googleKind(url)).toBeNull()
  })

  it('shows the kind above the box, and can be sent without the card', async () => {
    lookups.set(lockedDoc.url, lockedDoc)
    setup()
    type(`notes ${lockedDoc.url}`)
    expect(await screen.findByText('Google Docs')).toBeInTheDocument()
    expect(screen.getByText('Opens only for people with access')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove link preview' }))
    await send()
    expect(posts[0].message.linkPreview).toBe(false)
  })

  it('shows the name and the picture, or only the kind when it is not shared by link', async () => {
    listed.messages = [message(sheet.url, sheet), message(lockedDoc.url, lockedDoc, 'u1')]
    setup()
    const log = await screen.findByRole('log')
    const open = (await within(log).findByText('Q1 sales')).closest('a')!
    expect(open).toHaveAttribute('href', sheet.url)
    expect(open).toHaveAttribute('target', '_blank')
    expect(within(open).getByText('Google Sheets')).toBeInTheDocument()
    expect(open.querySelector('img')).toHaveAttribute('src', sheet.image!.url)
    const locked = within(log).getByText('Google Docs').closest('a')!
    expect(within(locked).getByText('Opens only for people with access')).toBeInTheDocument()
    expect(locked.querySelector('img')).toBeNull()
  })
})

describe('link card in a message', () => {
  it('puts a wide image on top, a square one on the left and text only without an image', async () => {
    listed.messages = [
      message(`watch ${video.url}`, video),
      message(logo.url, logo, 'u1'),
      message(`dates ${textOnly.url}`, textOnly),
      // 正文里已经没有这个网址（编辑后服务器还没推新版本）：不画
      message('edited away', video),
    ]
    setup()
    const log = await screen.findByRole('log')
    const wide = (await within(log).findByText('Roadmap 2027')).closest('a')!
    expect(wide).toHaveClass('link-card', 'is-wide')
    expect(wide).toHaveAttribute('href', video.url)
    expect(wide).toHaveAttribute('target', '_blank')
    expect(within(wide).getByText('One hour, three themes')).toBeInTheDocument()
    expect(wide.closest('.msg')).toHaveClass('has-card')

    const thumb = within(log).getByText('kunzz/chat').closest('a')!
    expect(thumb).toHaveClass('is-thumb')
    expect(thumb.closest('.msg')).toHaveClass('is-mine')

    const plain = within(log).getByText('Public holidays').closest('a')!
    expect(plain).not.toHaveClass('is-wide')
    expect(plain).not.toHaveClass('is-thumb')
    expect(within(plain).getByText('gov.my')).toBeInTheDocument()

    expect(within(log).getByText('edited away').closest('.msg')).not.toHaveClass('has-card')
    expect(log.querySelectorAll('.link-card')).toHaveLength(3)
  })
})
