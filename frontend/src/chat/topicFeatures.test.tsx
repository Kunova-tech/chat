import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 话题补上频道有的东西（头部分页、人数、通话、置顶），和所有会话都有的「媒体 / 文件 / 链接」

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
})

const channel = (id: string, name: string, patch: Partial<Conversation> = {}): Conversation => ({
  id,
  teamId: 't1',
  type: 'channel',
  name,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 1,
  lastReadSeq: 1,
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

const file = (id: string, fileName: string, mimeType: string, seq: number) => ({
  id, fileName, mimeType, size: 2048, image: mimeType.startsWith('image/'), thumbnail: mimeType.startsWith('image/'),
  messageId: `m${seq}`, seq, senderId: 'u2', createdAt: '2026-12-09T08:00:00Z',
})

function open(path: string, seed?: (server: Conversation[]) => void, messages: Message[] = []) {
  const hidden = new Set<string>()
  const server = [
    channel('c1', '综合', { isDefault: true }),
    channel('tp1', '需求', { parentId: 'c1', parentName: '综合' }),
  ]
  seed?.(server)
  const handler = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') {
      return {
        status: 200,
        body: {
          id: 'u1', email: 'ana@kunzz.example', displayName: 'Ana', companyName: 'K', role: 'employee', locale: 'zh-CN',
          theme: 'system', policyAccepted: true, avatarUrl: null,
        },
      }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'IT', role: 'member', memberCount: 2 }] }
    if (url.startsWith('/api/teams/t1/conversations')) return { status: 200, body: server }
    if (url.startsWith('/api/teams/t1/members')) return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (u.pathname === '/api/conversations/tp1/files') {
      const kind = u.searchParams.get('kind')
      const all = [file('f2', 'clip.mp4', 'video/mp4', 3), file('f1', 'photo.png', 'image/png', 2), file('f0', 'plan.pdf', 'application/pdf', 1), file('s0', 'song.mp3', 'audio/mpeg', 1)]
        .filter((f) => !hidden.has(f.messageId))
      const q = u.searchParams.get('q') ?? ''
      const files = all.filter((f) => f.fileName.includes(q)).filter((f) =>
        kind === 'media' ? /^(image|video)\//.test(f.mimeType) : kind === 'files' ? !/^(image|video)\//.test(f.mimeType) : true)
      if (kind !== 'media') {
        return { status: 200, body: { files, hasMore: false, total: files.length, senders: ['u2'], days: [{ date: '2026-12-09', count: files.length }] } }
      }
      // 媒体：f1 是另一个人前一天发的；那天一共 5 个，这一页只拉到 1 个
      const media = files.map((f) => (f.id === 'f1' ? { ...f, senderId: 'u1', createdAt: '2025-12-08T08:00:00Z' } : f))
      const sender = u.searchParams.get('sender')
      const shown = media.filter((f) => !sender || f.senderId === sender)
      if (u.searchParams.get('order') === 'oldest') shown.reverse()
      return {
        status: 200,
        body: {
          files: shown, hasMore: false, total: 6, senders: ['u1', 'u2'],
          days: [{ date: '2026-12-09', count: 1 }, { date: '2025-12-08', count: 5 }],
        },
      }
    }
    if (url === '/api/files/s0') return { status: 200, body: {} }
    if (u.pathname === '/api/conversations/tp1/links') {
      return {
        status: 200,
        body: {
          links: [{ url: 'https://docs.example.com/spec', messageId: 'm4', seq: 4, senderId: 'u2', createdAt: '2026-12-09T09:00:00Z', excerpt: '规格在 https://docs.example.com/spec' }],
          hasMore: false, nextSeq: null, total: 1, senders: ['u2'], days: [{ date: '2026-12-09', count: 1 }],
        },
      }
    }
    if (u.pathname === '/api/conversations/tp1/pin' && method === 'PUT') {
      const topic = server.find((c) => c.id === 'tp1')!
      Object.assign(topic, { pinned: (JSON.parse(init!.body as string) as { pinned: boolean }).pinned, pinPosition: 1 })
      return { status: 200, body: topic }
    }
    const single = u.pathname.match(/^\/api\/conversations\/(\w+)$/)
    if (single) return { status: 200, body: server.find((c) => c.id === single[1]) }
    if (url.includes('/calls/active')) return { status: 204 }
    if (url === '/api/messages/hide') {
      for (const id of (JSON.parse(init!.body as string) as { messageIds: string[] }).messageIds) hidden.add(id)
      return { status: 204 }
    }
    // 只问一条（很早以前的消息，本机没拉到）
    const before = Number(u.searchParams.get('before'))
    if (url.includes('/messages') && before) {
      return { status: 200, body: { messages: messages.filter((m) => m.seq < before && !hidden.has(m.id)).slice(-1), hasMore: false, syncSeq: null } }
    }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    if (url.startsWith('/api/calendar')) return { status: 200, body: [] }
    return { status: 404, body: { code: 'unknown' } }
  }
  return renderAt(path, handler)
}

describe('topics have what channels have', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('a topic has the header tabs and the meeting button like its channel', async () => {
    open('/t/t1/c/tp1')
    const tabs = await screen.findByRole('tablist', { name: '会话内容' })
    for (const name of [/消息/, /文件/, /置顶/, /日程/]) expect(within(tabs).getByRole('tab', { name })).toBeInTheDocument()
    // 顶上只有话题自己的名字，没有「# 频道 的话题 · 几人」那一行（点了会跳去频道）
    const head = screen.getByRole('heading', { level: 1 }).closest('header')!
    expect(head).not.toHaveTextContent('综合')
    expect(head).not.toHaveTextContent('人在线')
    // 频道和话题里是「开会」（大家随时加入），不是一对一的打电话
    expect(screen.getByRole('button', { name: /开会/ })).toBeInTheDocument()
  })

  it('Files splits into media, files and links', async () => {
    const { fetchMock } = open('/t/t1/c/tp1?tab=files')
    const sections = await screen.findByRole('tablist', { name: '文件分类' })
    // 媒体：图片和视频的方格
    expect(await screen.findByRole('button', { name: '查看大图：photo.png' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '播放视频：clip.mp4' })).toBeInTheDocument()
    expect(screen.queryByText('plan.pdf')).not.toBeInTheDocument()
    // 点视频：整屏看，左右翻到图片
    fireEvent.click(screen.getByRole('button', { name: '播放视频：clip.mp4' }))
    expect(await screen.findByRole('dialog', { name: '图片和视频' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: '第 2 个，共 2 个' })).toHaveTextContent('2 / 2')
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))

    fireEvent.click(within(sections).getByRole('tab', { name: '文件' }))
    expect(await screen.findByText('plan.pdf')).toBeInTheDocument()
    // 文件也按天分组
    expect(screen.getByRole('region', { name: /12月9日 2 个$/ })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/files?kind=files&timeZone='))).toBe(true)
    // PDF 点了在旁边打开（ADR-0038）；这一行能下载、跳到那条消息
    fireEvent.click(screen.getByRole('button', { name: '打开 plan.pdf' }))
    const viewer = await screen.findByRole('region', { name: /plan\.pdf/ })
    fireEvent.click(within(viewer).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('region', { name: /plan\.pdf/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: '下载' })[0]).toHaveAttribute('href', '/api/files/f0?download=true')
    // 音频点一行就在这里放，不是下载
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    URL.createObjectURL = vi.fn(() => 'blob:song')
    fireEvent.click(screen.getByRole('button', { name: '播放 song.mp3' }))
    await vi.waitFor(() => expect(play).toHaveBeenCalled())
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/files/s0')).toBe(true)
    // 按文件名找，问的是服务器；找不到说一声，筛选还在
    fireEvent.change(screen.getByRole('searchbox', { name: '按文件名找' }), { target: { value: '没有的' } })
    expect(await screen.findByText('没有符合条件的文件。')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox', { name: '按文件名找' }), { target: { value: '' } })
    expect(await screen.findByText('plan.pdf')).toBeInTheDocument()

    fireEvent.click(within(sections).getByRole('tab', { name: '链接' }))
    const link = await screen.findByRole('link', { name: /docs\.example\.com/ })
    expect(link).toHaveAttribute('href', 'https://docs.example.com/spec')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('region', { name: /12月9日 1 个$/ })).toContainElement(link)
    expect(within(sections).getByRole('tab', { name: /链接\s*1/ })).toBeInTheDocument()
    // 换顺序、筛选在链接里也有，问的是服务器
    fireEvent.click(screen.getByRole('button', { name: /^顺序/ }))
    fireEvent.click(screen.getByRole('option', { name: '旧的在前' }))
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => /\/links\?.*order=oldest/.test(String(url)))).toBe(true))
  })

  // 本机没拉到的老消息：plan.pdf 和 song.mp3 在同一条里，还写了字
  const oldMessage = (patch: Partial<Message> = {}) => ({
    id: 'm1', conversationId: 'tp1', seq: 1, updatedSeq: 1, senderId: 'u2', clientMsgId: 'x1', body: '方案在这里', createdAt: '2026-12-09T08:00:00Z',
    editedAt: null, deletedAt: null, reactions: [], mentionIds: [], mentionsAll: false, recallableUntil: null,
    attachments: [file('f0', 'plan.pdf', 'application/pdf', 1), file('s0', 'song.mp3', 'audio/mpeg', 1)], ...patch,
  }) as unknown as Message

  it('a file can be deleted from Files: says what goes with it, then leaves the list', async () => {
    const { fetchMock } = open('/t/t1/c/tp1?tab=files', undefined, [oldMessage()])
    fireEvent.click(within(await screen.findByRole('tablist', { name: '文件分类' })).getByRole('tab', { name: '文件' }))
    fireEvent.click(await screen.findByRole('button', { name: '删除 plan.pdf' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    expect(within(box).getByText('这条消息里一共有 2 个文件，会一起删除。')).toBeInTheDocument()
    expect(within(box).getByText('消息里写的字也会一起删除。')).toBeInTheDocument()
    // 别人发的：没有「为所有人撤回」
    expect(within(box).queryByRole('button', { name: '为所有人撤回' })).not.toBeInTheDocument()
    fireEvent.click(within(box).getByRole('button', { name: '删除' }))
    await vi.waitFor(() => expect(screen.queryByText('plan.pdf')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: '删除这条消息？' })).not.toBeInTheDocument()
    const call = fetchMock.mock.calls.find(([url]) => String(url) === '/api/messages/hide')
    expect(JSON.parse(call![1]!.body as string)).toEqual({ messageIds: ['m1'] })
  })

  it('my own recent file can be recalled for everyone from Files', async () => {
    open('/t/t1/c/tp1?tab=files', undefined, [oldMessage({ senderId: 'u1' })])
    fireEvent.click(within(await screen.findByRole('tablist', { name: '文件分类' })).getByRole('tab', { name: '文件' }))
    fireEvent.click(await screen.findByRole('button', { name: '删除 plan.pdf' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    expect(within(box).getByRole('button', { name: '为所有人撤回' })).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: '只对我删除' })).toBeInTheDocument()
  })

  it('media can be deleted from the tile and from the viewer, links too', async () => {
    const photo = oldMessage({ id: 'm2', seq: 2, body: '', attachments: [file('f1', 'photo.png', 'image/png', 2)] as unknown as Message['attachments'] })
    const link = oldMessage({ id: 'm4', seq: 4, attachments: [] })
    open('/t/t1/c/tp1?tab=files', undefined, [photo, link])
    expect(await screen.findByRole('button', { name: '删除 clip.mp4' })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '查看大图：photo.png' }))
    const viewer = await screen.findByRole('dialog', { name: '图片和视频' })
    fireEvent.click(within(viewer).getByRole('button', { name: '删除' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    expect(within(box).queryByText(/会一起删除/)).not.toBeInTheDocument()
    fireEvent.click(within(box).getByRole('button', { name: '删除' }))
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: '查看大图：photo.png' })).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: '图片和视频' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /链接/ }))
    fireEvent.click(await screen.findByRole('button', { name: '删除 https://docs.example.com/spec' }))
    expect(await screen.findByText('删除的是整条消息，不只是这个网址。')).toBeInTheDocument()
  })

  it('a channel shows media, files and links directly, without a channel library switch', async () => {
    open('/t/t1/c/c1?tab=files')
    expect(await screen.findByRole('tablist', { name: '文件分类' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: '频道文件' })).not.toBeInTheDocument()
  })

  it('Media is grouped by day with sender and time, and can be filtered and sorted', async () => {
    open('/t/t1/c/tp1?tab=files')
    // 不是今年的带年份；数量是服务器数的那天总数，不是这一页拉到几个
    const older = await screen.findByRole('region', { name: '2025年12月8日 5 个' })
    expect(within(older).getByText('你')).toBeInTheDocument()
    const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((x) => / 个$/.test(x ?? ''))
    expect(headings()).toHaveLength(2)
    expect(headings()[1]).toBe('2025年12月8日 5 个')
    expect(screen.getByRole('tab', { name: /媒体\s*6/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^顺序/ }))
    fireEvent.click(screen.getByRole('option', { name: '旧的在前' }))
    await vi.waitFor(() => expect(headings()[0]).toBe('2025年12月8日 5 个'))
    // 旧的在前时，看大图也按时间翻：图片在前、视频在后
    fireEvent.click(screen.getByRole('button', { name: '播放视频：clip.mp4' }))
    expect(await screen.findByRole('status', { name: '第 2 个，共 2 个' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))

    fireEvent.click(screen.getByRole('button', { name: /^发送人/ }))
    fireEvent.click(screen.getByRole('option', { name: '你' }))
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: '播放视频：clip.mp4' })).not.toBeInTheDocument())
    expect(await screen.findByRole('button', { name: '查看大图：photo.png' })).toBeInTheDocument()
  })

  it('a topic can be pinned, and then shows in Pinned with its channel name', async () => {
    open('/t/t1/c/tp1')
    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '置顶这个会话' }))
    // 名字写成「频道 › 话题」，看得出是哪个频道的
    const pinned = await screen.findByRole('list', { name: '已置顶' })
    expect(within(pinned).getByRole('link', { name: /综合 › 需求/ })).toHaveAttribute('href', '/t/t1/c/tp1')
  })
})

describe('media, files and links on the phone', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('opens from the ⋯ menu as the topic info page; back returns to the messages', async () => {
    open('/t/t1/c/tp1')
    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }))
    expect(await screen.findByRole('heading', { name: '话题资料' })).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: '文件分类' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    const back = document.querySelector('.convo-back')!
    expect(back).toHaveAttribute('href', '/t/t1/c/tp1')
  })

  it('a topic opened from the Teams page goes back to the Teams page, not its channel', async () => {
    open('/teams?open=t1')
    fireEvent.click(await screen.findByRole('link', { name: /需求/ }))
    expect(await screen.findByRole('link', { name: '返回' })).toHaveAttribute('href', '/teams?open=t1')
    // 打开话题资料再回来，返回还是回「团队」页
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
    await screen.findByRole('heading', { name: '话题资料' })
    fireEvent.click(screen.getByRole('link', { name: '返回' }))
    await screen.findByRole('button', { name: '更多操作' })
    expect(screen.getByRole('link', { name: '返回' })).toHaveAttribute('href', '/teams?open=t1')
  })

  it('a topic opened straight from its address goes back to its channel', async () => {
    open('/t/t1/c/tp1')
    expect(await screen.findByRole('link', { name: '返回' })).toHaveAttribute('href', '/t/t1/c/c1')
  })
})
