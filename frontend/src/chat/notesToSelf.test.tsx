import { screen, waitFor, within } from '@testing-library/react'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 「我的笔记」：跟自己聊天，聊天列表里一直有一行，点了才建
const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

const notes = (patch: Partial<Conversation> = {}): Conversation => ({
  id: 'n1',
  teamId: null,
  type: 'self',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

function backend(chats: Conversation[]) {
  const state = { chats }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: state.chats }
    if (url === '/api/chats/self' && method === 'POST') {
      const created = notes()
      state.chats = [created]
      return { status: 201, body: created }
    }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.startsWith('/api/users?ids=')) return { status: 200, body: [] }
    if (url.startsWith('/api/conversations/n1/messages') && method === 'GET') {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    if (url === '/api/conversations/n1') return { status: 200, body: state.chats[0] }
    return { status: 404, body: { code: 'unknown' } }
  }
  return handler
}

describe('notes to self', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('a placeholder row creates the notes chat on click and opens it', async () => {
    const { fetchMock, router } = renderAt('/chat', backend([]))

    const row = await screen.findByRole('button', { name: /我的笔记/ })
    expect(within(row).getByText('发给自己的文字、图片和文件')).toBeInTheDocument()
    fireEvent.click(row)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/n1'))
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url) === '/api/chats/self' && init?.method === 'POST')).toHaveLength(1)
    // 会话页：标题「我的笔记」，下面一句「只有你看得到」，没有打电话
    expect(await screen.findByRole('heading', { name: '我的笔记' })).toBeInTheDocument()
    expect(screen.getByText('只有你看得到')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /语音通话|视频通话/ })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('记点什么，或者把图片、文件发给自己')).toBeInTheDocument()
  })

  it('once it exists it is a normal chat row, with no 你： in front of the last note', async () => {
    const chat = notes({
      lastSeq: 1,
      lastReadSeq: 1,
      lastMessageAt: new Date().toISOString(),
      lastMessage: { seq: 1, senderId: 'u1', kind: 'text', text: '买牛奶' },
    })
    renderAt('/chat', backend([chat]))

    const link = await screen.findByRole('link', { name: /我的笔记/ })
    expect(link).toHaveAttribute('href', '/chat/c/n1')
    expect(within(link).getByText('买牛奶')).toBeInTheDocument()
    expect(within(link).queryByText(/你：/)).not.toBeInTheDocument()
    // 不再有占位的那一行
    expect(screen.queryByRole('button', { name: /我的笔记/ })).not.toBeInTheDocument()
  })
})
