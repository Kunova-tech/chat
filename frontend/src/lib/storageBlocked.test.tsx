import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me } from '../api/types'
import i18n, { setLanguage } from '../i18n'
import { renderAt } from '../test/render'
import { applyTheme, storedTheme } from './theme'

// 浏览器不让用 localStorage（无痕模式、禁用网站数据）时读写会抛异常，页面不能因此崩掉

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'light',
  policyAccepted: true,
  avatarUrl: null,
}

const chat: Conversation = {
  id: 'd1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
}

const people = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: null, active: true },
]

function backend(url: string, init?: RequestInit) {
  const method = init?.method ?? 'GET'
  const u = new URL(url, 'http://x')
  if (url === '/api/me') return { status: 200, body: me }
  if (url === '/api/auth/csrf') return { status: 204 }
  if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
  if (url === '/api/teams' && method === 'GET') return { status: 200, body: [] }
  if (url === '/api/chats' && method === 'GET') return { status: 200, body: [chat] }
  if (url === '/api/presence/status') return { status: 200, body: {} }
  if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
    const ids = u.searchParams.get('ids')!.split(',')
    return { status: 200, body: people.filter((p) => ids.includes(p.id)) }
  }
  if (u.pathname === '/api/users') return { status: 200, body: people.filter((p) => p.id !== 'u1') }
  if (url.startsWith('/api/conversations/') && url.includes('/messages') && method === 'GET') {
    return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
  }
  return { status: 404, body: { code: 'unknown' } }
}

const blocked = () => {
  throw new DOMException('The operation is insecure.', 'SecurityError')
}

describe('storage blocked', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('chatsStillOpen: /chat shows the chats and opens the last one', async () => {
    const { router } = renderAt('/chat', backend)

    expect(await screen.findByRole('complementary', { name: '聊天' })).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/d1'))
    expect((await screen.findAllByText('王芳')).length).toBeGreaterThan(0)
    // 账号里的浅色照样用上，只是记不到本机
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('preferencesFallBack: theme and language still switch, reads give nothing', async () => {
    expect(storedTheme()).toBeNull()
    applyTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    await setLanguage('en')
    expect(i18n.language).toBe('en')
  })

  it('modulesLoad: theme and i18n load when storage throws from the start', async () => {
    vi.resetModules()
    await expect(import('./theme')).resolves.toBeDefined()
    await expect(import('../i18n')).resolves.toBeDefined()
  })
})
