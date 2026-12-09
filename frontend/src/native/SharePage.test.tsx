import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me } from '../api/types'
import { renderAt } from '../test/render'
import type { ChatNativeBridge, SharedItem } from './bridge'

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', () => ({
  LOCK_AFTER_CHOICES: [0, 60, 300, 900],
  get native() {
    return shell.current
  },
  get isNativeApp() {
    return shell.current !== undefined
  },
}))

const { resetSharedForTests } = await import('./sharedItems')

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'en',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

const conversation = (patch: Partial<Conversation>): Conversation => ({
  id: 'x',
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
  ...patch,
})

const chats = [
  conversation({ id: 'c-old', memberIds: ['u1', 'u2'], lastMessageAt: '2026-12-01T00:00:00Z' }),
  conversation({ id: 'c-new', type: 'group', name: null, memberIds: ['u1', 'u2', 'u3'], lastMessageAt: '2026-12-05T00:00:00Z' }),
]
const channels = [
  conversation({ id: 'ch1', teamId: 't1', type: 'channel', name: 'General', lastMessageAt: '2026-12-03T00:00:00Z' }),
  // 公告模式，我在这个团队只是成员：发不了，不该出现在列表里
  conversation({ id: 'ch2', teamId: 't1', type: 'channel', name: 'Notices', postPolicy: 'leaders', lastMessageAt: '2026-12-04T00:00:00Z' }),
]
const people = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: 'Wang Fang', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  { id: 'u3', displayName: 'Li Na', email: 'li@kunzz.example', avatarUrl: null, active: true },
]

function handler(url: string, init?: RequestInit) {
  const method = init?.method ?? 'GET'
  const u = new URL(url, 'http://x')
  if (url === '/api/me') return { status: 200, body: me }
  if (url === '/api/auth/csrf') return { status: 204 }
  if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
  if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'IT', role: 'member', memberCount: 2 }] }
  if (url === '/api/chats') return { status: 200, body: chats }
  if (url === '/api/presence/status') return { status: 200, body: {} }
  if (u.pathname === '/api/users') return { status: 200, body: people }
  if (url.startsWith('/api/teams/t1/conversations')) return { status: 200, body: channels }
  if (url.startsWith('/api/teams/t1/members')) return { status: 200, body: [] }
  if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
  return { status: 404, body: { code: 'unknown' } }
}

/** 假外壳：网页说「用完了」（finishShare）之前，再取还是同一份（页面中途刷新也不丢）；文件一段一段读 */
function fakeShell(shared: { items: (SharedItem & { bytes?: string })[]; tooLarge?: string[]; failed?: string[] }) {
  let pending: typeof shared | null = shared
  const finishShare = vi.fn(async () => {
    pending = null
  })
  const take = vi.fn(async () => {
    const out = pending ?? { items: [] }
    return { items: out.items.map(({ bytes: _bytes, ...item }) => item), tooLarge: out.tooLarge ?? [], failed: out.failed ?? [], ignored: 0 }
  })
  shell.current = {
    setTheme: async () => undefined,
    getInfo: async () => ({ version: '0.1.0', versionCode: 100, platform: 'android', pushProvider: 'none', dev: false }),
    addListener: (() => ({ remove: () => undefined })) as unknown as ChatNativeBridge['addListener'],
    takeSharedItems: take,
    finishShare,
    readSharedFile: async ({ id, offset, length }) => {
      const item = shared.items.find((i) => i.kind === 'file' && i.id === id)
      const all = item?.bytes ?? ''
      return { base64: btoa(all.slice(offset, offset + length)) }
    },
  }
  return Object.assign(take, { finishShare })
}

afterEach(() => {
  shell.current = undefined
  resetSharedForTests()
})

describe('分享进来', () => {
  it('列出最近的聊天和频道，新的在前；选一个后带着文字和文件进去，不自动发送', async () => {
    const take = fakeShell({
      items: [
        { kind: 'text', text: 'Look https://example.com' },
        { kind: 'file', id: 'f1', name: 'photo.jpg', type: 'image/jpeg', size: 5, bytes: 'hello' },
      ],
    })
    const { router, fetchMock } = renderAt('/share', handler)

    // 小群用成员名字当标题：Wang Fang, Li Na（12-05）在前，然后 General（12-03），最后和 Wang Fang 的私聊（12-01）
    await screen.findByRole('button', { name: /General/ })
    const options = screen.getAllByRole('button', { name: /Li Na|General|Wang Fang/ })
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('Wang Fang, Li Na'),
      expect.stringContaining('General'),
      expect.stringMatching(/Wang Fang$/),
    ])
    expect(screen.getByText('photo.jpg')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Li Na/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/c-new'))
    expect(await screen.findByDisplayValue('Look https://example.com')).toBeInTheDocument()
    // 图片在输入框里直接预览（夹在字后面）
    expect(await screen.findByRole('img', { name: 'photo.jpg' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/messages') && init?.method === 'POST')).toBe(false)
    expect(take).toHaveBeenCalledTimes(1)
    // 选好了才告诉外壳可以删掉缓存
    expect(take.finishShare).toHaveBeenCalledTimes(1)
  })

  it('不列出我发不了消息的公告频道', async () => {
    fakeShell({ items: [{ kind: 'text', text: 'hello' }] })
    renderAt('/share', handler)
    expect(await screen.findByRole('button', { name: /General/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Notices/ })).not.toBeInTheDocument()
  })

  it('按名字搜', async () => {
    fakeShell({ items: [{ kind: 'text', text: 'hi' }] })
    renderAt('/share', handler)
    await screen.findByRole('button', { name: /General/ })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'gen' } })
    expect(screen.getByRole('button', { name: /General/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Li Na/ })).toBeNull()
  })

  it('没有分享内容（直接打开 /share）：回到聊天', async () => {
    fakeShell({ items: [] })
    const { router } = renderAt('/share', handler)
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })

  it('有文件超过 25 MB：提示没带上', async () => {
    fakeShell({ items: [{ kind: 'text', text: 'hi' }], tooLarge: ['big.mp4', 'huge.mov'] })
    renderAt('/share', handler)
    expect(await screen.findByText(/2 files are over 25 MB/)).toBeInTheDocument()
  })

  it('文件读不出来（分享方没给权限）：说出来，不悄悄回到聊天', async () => {
    fakeShell({ items: [], failed: ['red.png'] })
    const { router } = renderAt('/share', handler)
    expect(await screen.findByText(/Couldn’t read 1 file.*red.png/)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/share')
  })
})
