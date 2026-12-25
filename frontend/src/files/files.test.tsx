import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CenterFile, FileOverview } from '../api/fileCenter'
import type { Conversation, Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { fileBadge, fileTime } from './fileKind'

// 「文件」页：竖栏入口、左栏的数字、最近收到、文件表（发在哪、谁发的）、类型和名字筛选、收藏、跳到消息、手机上从「更多」进来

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
const photo = file({ id: 'p1', fileName: '现场照片.jpg', mimeType: 'image/jpeg', image: true, thumbnail: true })
const clip = file({ id: 'v1', fileName: '发布会.mp4', mimeType: 'video/mp4' })
const mine = file({ id: 'f3', fileName: '年度计划汇报.pptx', mimeType: 'application/vnd.ms-powerpoint', senderId: 'u1', senderName: 'Ana' })

const overview: FileOverview = {
  received: 2,
  mine: 1,
  starred: 0,
  senders: [{ userId: 'u2', displayName: '周航', count: 2, latest: new Date().toISOString() }],
  conversations: [{ conversationId: 'd1', type: 'dm', teamId: null, count: 2, latest: new Date().toISOString() }],
}

function backend() {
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
    if (u.pathname === '/api/files/overview') return { status: 200, body: overview }
    if (u.pathname === '/api/files') {
      state.lists.push(u)
      const p = u.searchParams
      if (p.get('type') === 'images') return { status: 200, body: { files: [photo], nextCursor: null } }
      if (p.get('type') === 'videos') return { status: 200, body: { files: [clip], nextCursor: null } }
      let shown = [budget, plan, mine]
      if (p.get('scope') === 'received') shown = shown.filter((f) => f.senderId !== 'u1')
      if (p.get('type') === 'pdf') shown = shown.filter((f) => f.mimeType === 'application/pdf')
      if (p.get('q')) shown = shown.filter((f) => f.fileName.includes(p.get('q')!))
      return { status: 200, body: { files: shown.slice(0, Number(p.get('limit') ?? 30)), nextCursor: null } }
    }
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
  it('showsRecentlyReceivedAndEveryFileWithWhereAndWho', async () => {
    const { handler } = backend()
    renderAt('/files', handler)

    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    expect(within(rail).getByRole('link', { name: '文件' })).toHaveAttribute('aria-current', 'page')

    // 左栏：收到的 2、我发的 1、收藏 0，常去的聊天是和周航的私聊
    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    await waitFor(() => expect(within(nav).getByRole('link', { name: /收到的/ })).toHaveTextContent('2'))
    expect(within(nav).getByRole('link', { name: /我发的/ })).toHaveTextContent('1')
    await waitFor(() => expect(within(nav).getByRole('link', { name: /周航/ })).toHaveAttribute('href', '/files/chats/d1'))

    // 最近收到：只有别人发的
    const recent = await screen.findByRole('region', { name: '最近收到' })
    await waitFor(() => expect(within(recent).getAllByRole('listitem')).toHaveLength(2))
    expect(recent).toHaveTextContent('12月报销汇总.xlsx')
    expect(recent).not.toHaveTextContent('年度计划汇报.pptx')

    // 全部文件：四列，发在哪（频道写「报销 · 研发部」，私聊写对方）和谁发的
    const table = await screen.findByRole('table')
    const rows = await within(table).findAllByRole('row')
    expect(rows).toHaveLength(4)
    await waitFor(() => expect(rows[1]).toHaveTextContent('报销 · 研发部'))
    expect(rows[1]).toHaveTextContent('周航')
    expect(rows[1]).toHaveTextContent('12月报销汇总.xlsx')
    await waitFor(() => expect(rows[2]).toHaveTextContent('首页改版-第二稿.pdf'))
    expect(rows[3]).toHaveTextContent('Ana')
    // 不是图片的文件点名字就是下载
    expect(within(rows[2]).getByRole('link', { name: '打开 首页改版-第二稿.pdf' })).toHaveAttribute('href', '/api/files/f1?download=true')
  })

  it('filtersByTypeAndName', async () => {
    const { state, handler } = backend()
    renderAt('/files', handler)
    const all = await screen.findByRole('region', { name: '全部文件' })
    fireEvent.click(within(all).getByRole('button', { name: 'PDF' }))
    await waitFor(() => expect(within(all).getAllByRole('row')).toHaveLength(2))
    expect(state.lists.some((u) => u.searchParams.get('type') === 'pdf')).toBe(true)

    fireEvent.click(within(all).getByRole('button', { name: '全部' }))
    fireEvent.change(within(all).getByRole('searchbox', { name: '按名称或人筛选' }), { target: { value: '年度' } })
    await waitFor(() => expect(state.lists.some((u) => u.searchParams.get('q') === '年度')).toBe(true))
    await waitFor(() => expect(within(all).getAllByRole('row')).toHaveLength(2))
    expect(within(all).getByRole('table')).toHaveTextContent('年度计划汇报.pptx')
  })

  it('showsPhotosAndVideosOnTheirOwnPagesAsAnAlbum', async () => {
    const { state, handler } = backend()
    const { router } = renderAt('/files/images', handler)
    const nav = await screen.findByRole('navigation', { name: '文件分类' })
    expect(within(nav).getByRole('link', { name: '图片' })).toHaveAttribute('href', '/files/images')
    expect(within(nav).getByRole('link', { name: '视频' })).toHaveAttribute('href', '/files/videos')

    // 图片页：相册，不是表；格子里是缩略图
    await screen.findByRole('button', { name: '打开 现场照片.jpg' })
    expect(screen.queryByRole('table')).toBeNull()
    expect(document.querySelector('.files-album img')).toHaveAttribute('src', '/api/files/p1/thumbnail')
    expect(state.lists.at(-1)?.searchParams.get('type')).toBe('images')

    fireEvent.click(within(nav).getByRole('link', { name: '视频' }))
    await screen.findByRole('button', { name: '打开 发布会.mp4' })
    expect(state.lists.at(-1)?.searchParams.get('type')).toBe('videos')
    expect(document.querySelector('.files-album .file-art-video')).not.toBeNull()

    // 以前的「图片和视频」地址跳到图片
    await act(() => router.navigate('/files/media'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/files/images'))
  })

  it('showsPhotoThumbnailsInTheTable', async () => {
    const { handler } = backend()
    renderAt('/files', handler)
    const all = await screen.findByRole('region', { name: '全部文件' })
    // 类型按钮：图片和视频分开
    fireEvent.click(within(all).getByRole('button', { name: '图片' }))
    await waitFor(() => expect(within(all).getAllByRole('row')).toHaveLength(2))
    expect(within(all).getByRole('button', { name: '视频' })).toBeInTheDocument()
    const small = document.querySelector('.files-table .file-art img')!
    expect(small).toHaveAttribute('src', '/api/files/p1/thumbnail')
    // 小图上鼠标右键：复制、下载这张图，不用先点开
    fireEvent.pointerDown(small, { pointerType: 'mouse', button: 2 })
    expect(fireEvent.contextMenu(small, { clientX: 20, clientY: 20 })).toBe(false)
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['复制图片', '下载'])
  })

  it('starsAFileAndJumpsToItsMessage', async () => {
    const { state, handler } = backend()
    const { router } = renderAt('/files/received', handler)
    expect(await screen.findByRole('heading', { level: 1, name: '收到的' })).toBeInTheDocument()
    const table = await screen.findByRole('table')
    const rows = await within(table).findAllByRole('row')
    expect(rows).toHaveLength(3)

    fireEvent.click(within(rows[2]).getByRole('button', { name: '收藏' }))
    await waitFor(() => expect(state.stars).toEqual(['PUT f1']))
    expect(await within(rows[2]).findByRole('button', { name: '取消收藏' })).toHaveAttribute('aria-pressed', 'true')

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
    await waitFor(() => expect(router.state.location.pathname).toBe('/files'))
    // 顶部是返回和标题，下面一排按钮代替左栏，文件一行一个
    expect(await screen.findByRole('navigation', { name: '文件分类' })).toHaveTextContent('收到的')
    const all = await screen.findByRole('region', { name: '全部文件' })
    await waitFor(() => expect(within(all).getAllByRole('listitem')).toHaveLength(3))
    expect(within(all).getAllByRole('listitem')[0]).toHaveTextContent('周航 · 报销 · 研发部')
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
