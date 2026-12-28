import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CenterFile, FileOverview } from '../api/fileCenter'
import type { Conversation, Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { fileBadge, fileTime } from './fileKind'

// 「文件」页：只有存进来的文件，聊天附件不列；旧地址去「我的文件」；以前收藏过的聊天附件还在「收藏」里；手机上从「更多」进来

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

const file = (patch: Partial<CenterFile> & { id: string; fileName: string }): CenterFile => ({
  mimeType: 'application/pdf',
  size: 3_900_000,
  image: false,
  thumbnail: false,
  messageId: `m-${patch.id}`,
  seq: 7,
  senderId: 'u2',
  senderName: '周航',
  conversationId: 'd1',
  conversationType: 'dm',
  teamId: null,
  starred: false,
  createdAt: new Date().toISOString(),
  ...patch,
})

const plan = file({ id: 'f1', fileName: '首页改版-第二稿.pdf' })
const budget = file({
  id: 'f2',
  fileName: '12月报销汇总.xlsx',
  mimeType: 'application/vnd.ms-excel',
  conversationId: 'c1',
  conversationType: 'channel',
  teamId: 't1',
  seq: 12,
})
const saved = {
  id: 'x1', name: '合同.pdf', folder: false, parentId: null, mimeType: 'application/pdf', size: 2048, image: false, thumbnail: false,
  childCount: 0, ownerId: 'u1', preview: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), shares: [],
}

const overview: FileOverview = {
  received: 2,
  mine: 1,
  starred: 0,
  senders: [{ userId: 'u2', displayName: '周航', count: 2, latest: new Date().toISOString() }],
  conversations: [{ conversationId: 'd1', type: 'dm', teamId: null, count: 2, latest: new Date().toISOString() }],
}

/** starred：以前收藏过几个聊天附件 */
function backend(starred = 0) {
  const state = { lists: [] as URL[], stars: [] as string[] }
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: me }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: 'x' } }
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: '研发部', role: 'member', memberCount: 2 }] }
    if (url === '/api/chats') return { status: 200, body: [conversation({ id: 'd1' })] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/users') return { status: 200, body: [{ id: 'u2', displayName: '周航', email: 'z@x', avatarUrl: null, active: true }] }
    if (/^\/api\/teams\/t1\/conversations/.test(url)) {
      return { status: 200, body: [conversation({ id: 'c1', teamId: 't1', type: 'channel', name: '报销' })] }
    }
    if (/^\/api\/teams\/t1\/members/.test(url)) return { status: 200, body: [] }
    if (url.startsWith('/api/conversations/') && url.includes('/messages')) {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    if (u.pathname === '/api/activity/unread-count') return { status: 200, body: { count: 0 } }
    if (u.pathname === '/api/files/overview') return { status: 200, body: { ...overview, starred } }
    if (u.pathname === '/api/files') {
      state.lists.push(u)
      return { status: 200, body: { files: [budget, plan].map((f) => ({ ...f, starred: true })), nextCursor: null } }
    }
    if (u.pathname === '/api/drive/items') return { status: 200, body: { id: null, role: 'owner', path: [], shares: [], sharedAbove: false, items: [saved] } }
    if (u.pathname === '/api/drive/usage') return { status: 200, body: { used: 2048, trash: 0, quota: 5_368_709_120 } }
    if (['/api/drive/starred', '/api/drive/recent', '/api/drive/teams', '/api/drive/shared'].includes(u.pathname)) return { status: 200, body: [] }
    const star = /^\/api\/files\/([^/]+)\/star$/.exec(url)
    if (star) {
      state.stars.push(`${method} ${star[1]}`)
      return { status: 204 }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { state, handler }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
  stubViewport(false)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('files page', () => {
  it('showsOnlySavedFilesNotWhatWasSentInChats', async () => {
    const { state, handler } = backend()
    const { router } = renderAt('/files', handler)

    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    expect(within(rail).getByRole('link', { name: '文件' })).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(router.state.location.pathname).toBe('/files/drive'))

    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(['我的文件', '共享给我', '收藏', '回收站'])
    expect(await screen.findByText('合同.pdf')).toBeInTheDocument()
    // 聊天里发过的一个都不列，也不去查
    expect(screen.queryByText('首页改版-第二稿.pdf')).not.toBeInTheDocument()
    expect(state.lists).toHaveLength(0)
  })

  it.each(['received', 'mine', 'images', 'media', 'people/u2', 'chats/d1'])('sendsTheOldAddress/files/%sToMyFiles', async (old) => {
    const { handler } = backend()
    const { router } = renderAt(`/files/${old}`, handler)
    await waitFor(() => expect(router.state.location.pathname).toBe('/files/drive'))
  })

  it('keepsTheFileToOpenWhenGoingToMyFiles', async () => {
    const { handler } = backend()
    const { router } = renderAt('/files?open=x1&panel=comments', handler)
    await waitFor(() => expect(router.state.location.pathname).toBe('/files/drive'))
    expect(router.state.location.search).toBe('?open=x1&panel=comments')
  })

  it('saysSoWhenNothingIsStarred', async () => {
    const { handler } = backend()
    renderAt('/files/starred', handler)
    expect(await screen.findByText(/还没有收藏的文件/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '以前在聊天文件里收藏的' })).not.toBeInTheDocument()
  })

  it('stillListsChatFilesStarredBefore', async () => {
    const { state, handler } = backend(2)
    const { router } = renderAt('/files/starred', handler)
    const old = await screen.findByRole('region', { name: '以前在聊天文件里收藏的' })
    const rows = await within(old).findAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(state.lists.every((u) => u.searchParams.get('scope') === 'starred')).toBe(true)
    fireEvent.click(within(rows[2]).getByRole('button', { name: '取消收藏' }))
    await waitFor(() => expect(state.stars).toEqual(['DELETE f1']))

    // 点「发在」跳到那条消息（会话页读了 ?m= 就把它从地址里去掉，所以记下跳过去时的地址）
    const visited: string[] = []
    router.subscribe((s) => visited.push(`${s.location.pathname}${s.location.search}`))
    fireEvent.click(within(rows[1]).getByRole('button', { name: '到聊天里看 12月报销汇总.xlsx 那条消息' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/c/c1'))
    expect(visited[0]).toBe('/t/t1/c/c1?m=m-f2&seq=12')
  })

  it('opensFromMoreOnPhones', async () => {
    stubViewport(true)
    const { handler } = backend()
    const { router } = renderAt('/more', handler)
    fireEvent.click(await screen.findByRole('link', { name: '文件' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/files/drive'))
    // 顶部是返回和标题，下面一排按钮代替左栏
    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(['我的文件', '共享给我', '收藏', '回收站'])
    expect(await screen.findByText('合同.pdf')).toBeInTheDocument()
  })
})

describe('file kinds', () => {
  it('picksABadgeFromTheTypeOrTheName', () => {
    expect(fileBadge('application/pdf', 'a.pdf')).toBe('pdf')
    expect(fileBadge('application/msword', 'a.docx')).toBe('doc')
    expect(fileBadge('application/octet-stream', 'a.xlsx')).toBe('xls')
    expect(fileBadge('image/png', 'a.png')).toBe('img')
    expect(fileBadge('application/octet-stream', 'a.bin')).toBe('file')
  })

  it('writesTodayAndYesterdayWithTheTime', () => {
    const t = i18n.getFixedT('zh')
    const now = new Date(2026, 11, 10, 15, 0)
    expect(fileTime(new Date(2026, 11, 10, 10, 2).toISOString(), 'zh', t, now)).toBe('今天 10:02')
    expect(fileTime(new Date(2026, 11, 9, 17, 40).toISOString(), 'zh', t, now)).toBe('昨天 17:40')
    expect(fileTime(new Date(2026, 11, 5, 9, 0).toISOString(), 'zh', t, now)).toBe('12月5日')
  })
})
