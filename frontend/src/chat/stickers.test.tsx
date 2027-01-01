import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { CompanyPack, MyStickers } from '../api/stickers'
import type { Conversation, Message, StickerInfo } from '../api/types'
import { activityDetail } from '../activity/activityText'
import i18n from '../i18n'
import { seenText } from '../test/emojiText'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import { MessageItem } from './MessageItem'
import type { MemberMap } from './names'
import { useRecentStickers } from './recentStickers'
import { useReplyDraft } from './replyDraft'
import { moveTo, moveToFront, stickerLayout, stickerSize } from './stickerImage'
import { useStickerUploads } from './stickerUploads'
import { send } from './sync'
import { hoverMessages } from '../test/messageTools'

vi.mock('./sync', () => ({
  send: vi.fn(),
  toggleReaction: vi.fn(async () => {}),
  edit: vi.fn(async () => {}),
  recall: vi.fn(async () => {}),
}))

// jsdom 没有 showModal：补一个
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])

const cat: StickerInfo = { id: 's1', packId: 'p1', url: '/api/stickers/files/aaaaaaaaaaaaaaaaaaaa.png', width: 512, height: 256, emoji: '😺' }
const dog: StickerInfo = { id: 's2', packId: 'p1', url: '/api/stickers/files/bbbbbbbbbbbbbbbbbbbb.png', width: 512, height: 512, emoji: null }
const fav = (s: StickerInfo): StickerInfo => ({ ...s, packId: 'fav' })
const companyPack = (patch: Partial<CompanyPack> = {}): CompanyPack =>
  ({ id: 'cp1', name: '公司表情', published: true, hidden: false, everyone: true, audience: null, stickers: [{ ...cat, id: 'c1', packId: 'cp1' }], ...patch })
const stickers = (patch: Partial<MyStickers> = {}): MyStickers => ({ favorites: [], company: [], canEdit: false, ...patch })

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    seq: 1,
    updatedSeq: 1,
    senderId: 'u2',
    clientMsgId: 'x1',
    body: '',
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
    sticker: cat,
    ...patch,
  }) as Message

interface Call {
  method: string
  path: string
  body: unknown
}
/** 假的服务器：按「方法 路径」回答，记下所有请求 */
function fakeServer(routes: Record<string, unknown>) {
  const calls: Call[] = []
  document.cookie = 'XSRF-TOKEN=test'
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase()
      calls.push({ method, path, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body instanceof FormData ? init.body : undefined })
      const key = `${method} ${path}`
      const wildcard = Object.keys(routes).find((k) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))
      const answer = routes[key] ?? (wildcard ? routes[wildcard] : undefined)
      if (answer === undefined) return new Response(null, { status: 204 })
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }),
  )
  return calls
}

function setup(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

const conversation = {
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: true,
  isDefault: false,
  lastSeq: 1,
  lastReadSeq: 1,
  unreadCount: 0,
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  notifyLevel: 'all',
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  postPolicy: 'everyone',
  recentPosition: null,
} as unknown as Conversation

describe('stickers', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    useRecentStickers.setState({ list: [] })
    useReplyDraft.setState({ byConversation: {} })
    useStickerUploads.setState({ pending: [] })
  })
  afterEach(() => vi.unstubAllGlobals())

  const openPanel = async () => {
    fireEvent.click(screen.getByRole('button', { name: '贴纸' }))
    return screen.findByRole('dialog', { name: '贴纸' })
  }

  it('a sticker message shows the picture without a bubble and has no edit or copy', () => {
    setup(<MessageItem message={message({ senderId: 'u1' })} grouped={false} members={members} active={false} onActivate={() => {}} />)
    const img = screen.getByRole('img', { name: '贴纸 😺' })
    expect(img.getAttribute('src')).toBe(`${cat.url}/chat`)
    expect(img.getAttribute('width')).toBe('160')
    expect(img.getAttribute('height')).toBe('80')
    expect(img.closest('.msg')!.className).toContain('is-bare')
    hoverMessages()
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    const items = screen.getAllByRole('menuitem').map((b) => b.textContent)
    expect(items).not.toContain('编辑')
    expect(items).not.toContain('复制文字')
    expect(items).toContain('添加到贴纸')
  })

  it('tapping someone else\'s sticker shows just that one and adds a copy to my favorites', async () => {
    const calls = fakeServer({ 'GET /api/stickers': stickers(), 'POST /api/stickers/s1/saved': fav({ ...cat, id: 's9' }) })
    setup(<MessageItem message={message()} grouped={false} members={members} active={false} onActivate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '贴纸 😺' }))
    const dialog = await screen.findByRole('dialog', { name: '贴纸' })
    expect(within(dialog).getAllByRole('img')).toHaveLength(1)
    const add = await within(dialog).findByRole('button', { name: '添加到收藏' })
    await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false))
    fireEvent.click(add)
    await within(dialog).findByText('已添加到贴纸的「收藏」')
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/stickers/s1/saved', body: {} })
  })

  it('a sticker already in my favorites says so; a company sticker names its pack and can be shown again', async () => {
    const calls = fakeServer({
      'GET /api/stickers': stickers({ favorites: [fav({ ...cat, id: 's9' })], company: [companyPack({ hidden: true, stickers: [cat] })] }),
    })
    setup(<MessageItem message={message()} grouped={false} members={members} active={false} onActivate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '贴纸 😺' }))
    const dialog = await screen.findByRole('dialog', { name: '贴纸' })
    expect((await within(dialog).findByRole('button', { name: '已在收藏里' })).hasAttribute('disabled')).toBe(true)
    expect(within(dialog).getByText('公司贴纸 · 公司表情')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '在面板里显示' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/stickers/packs/cp1/hidden', body: { hidden: false } }))
  })

  it('a reply to a sticker quotes it as 贴纸 and its emoji', () => {
    const reply = message({ id: 'm2', body: '哈哈', sticker: null, replyToId: 'm1', replyTo: { id: 'm1', senderId: 'u2', body: '', deleted: false, sticker: cat } })
    setup(<MessageItem message={reply} grouped={false} members={members} active={false} onActivate={() => {}} />)
    expect(seenText(document.querySelector('.quote-body'))).toBe('贴纸 😺')
  })

  it('the panel opens on favorites and sends a sticker on its own, keeping the typed text and the panel open', async () => {
    fakeServer({ 'GET /api/stickers': stickers({ favorites: [fav(cat), fav(dog)] }) })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const input = screen.getByLabelText('发消息') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '还没发的字' } })

    const panel = await openPanel()
    const cell = await within(panel).findByRole('button', { name: '贴纸 😺' })
    expect(within(panel).getByRole('tab', { name: '收藏' }).getAttribute('aria-selected')).toBe('true')
    // 收藏的第一格是「＋」
    expect(within(panel).getByRole('button', { name: '加贴纸' })).toBeTruthy()
    fireEvent.click(cell)

    expect(send).toHaveBeenCalledWith('c1', { body: '', replyToId: null, sticker: fav(cat) })
    expect(input.value).toBe('还没发的字')
    expect(useRecentStickers.getState().list.map((s) => s.id)).toEqual(['s1'])
    // 面板不关、还停在收藏（像微信、Telegram），可以接着发
    expect(screen.getByRole('dialog', { name: '贴纸' })).toBe(panel)
    expect(within(panel).getByRole('tab', { name: '收藏' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(within(panel).getByRole('button', { name: '贴纸' }))
    expect(send).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '贴纸' })).toBeNull()

    // 再打开：先看「最近用过」
    const again = await openPanel()
    expect(within(again).getByRole('tab', { name: '最近用过' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '贴纸' })).toBeNull()
  })

  it('picking several pictures adds each to favorites; one that can\'t be used waits with a retry', async () => {
    const calls = fakeServer({ 'GET /api/stickers': stickers(), 'POST /api/stickers/favorites': fav(cat) })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const panel = await openPanel()
    const input = within(panel).getByLabelText('加贴纸', { selector: 'input' }) as HTMLInputElement
    const gif = new File([new Uint8Array([0x47, 0x49, 0x46])], 'a.gif', { type: 'image/gif' })
    const text = new File(['hi'], 'a.txt', { type: 'text/plain' })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    fireEvent.change(input, { target: { files: [gif, text] } })
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/stickers/favorites')).toHaveLength(1))
    const upload = calls.find((c) => c.path === '/api/stickers/favorites')!
    expect((upload.body as FormData).get('file')).toBeInstanceOf(File)
    const retry = await within(panel).findByRole('button', { name: /只能用 JPEG、PNG、WebP 或 GIF 图片/ })
    expect(retry).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: '不加这张了' }))
    expect(useStickerUploads.getState().pending).toHaveLength(0)
  })

  it('organize: choose stickers, then delete them or move them to the front', async () => {
    const calls = fakeServer({ 'GET /api/stickers': stickers({ favorites: [fav(cat), fav(dog)] }) })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const panel = await openPanel()
    // 整理收在包名右边的 ⋯ 里
    expect(within(panel).queryByRole('button', { name: '整理' })).toBeNull()
    fireEvent.click(await within(panel).findByRole('button', { name: '整理和管理这个包' }))
    fireEvent.click(within(panel).getByRole('button', { name: '整理' }))
    expect(within(panel).queryByRole('button', { name: '加贴纸' })).toBeNull()
    fireEvent.click(within(panel).getByRole('button', { name: '贴纸' }))
    expect(within(panel).getByText('已选 1 张')).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: '移到最前' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/stickers/packs/fav/stickers/order', body: { ids: ['s2', 's1'] } }))
    fireEvent.click(within(panel).getByRole('button', { name: '贴纸 😺' }))
    fireEvent.click(within(panel).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/delete'))).toMatchObject({ path: '/api/stickers/packs/fav/stickers/delete', body: { ids: ['s1'] } }))
    expect(send).not.toHaveBeenCalled()
  })

  it('company packs: everyone can hide one; an editor sees drafts, publishes and chooses who can use it', async () => {
    const draft = companyPack({ id: 'cp2', name: '新表情', published: false, stickers: [] })
    const calls = fakeServer({
      'GET /api/stickers': stickers({ company: [companyPack(), draft], canEdit: true }),
      'GET /api/stickers/audience-options': {
        people: [{ id: 'u2', displayName: '王芳', avatarUrl: null, departmentId: 'd1' }],
        departments: [{ id: 'd1', nameZh: '设计部', nameEn: 'Design' }],
        teams: [{ id: 't1', name: '市场' }],
      },
      'PATCH /api/stickers/packs/cp2': draft,
    })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const panel = await openPanel()
    fireEvent.click(await within(panel).findByRole('tab', { name: '公司表情' }))
    // 管理的按钮都收在 ⋯ 里，平时面板里只有贴纸
    expect(within(panel).queryByRole('button', { name: '在我的面板里隐藏这个包' })).toBeNull()
    fireEvent.click(within(panel).getByRole('button', { name: '整理和管理这个包' }))
    fireEvent.click(within(panel).getByRole('button', { name: '在我的面板里隐藏这个包' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/stickers/packs/cp1/hidden', body: { hidden: true } }))

    fireEvent.click(within(panel).getByRole('tab', { name: '新表情（草稿）' }))
    expect(within(panel).getByText('草稿')).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: '整理和管理这个包' }))
    fireEvent.click(within(panel).getByRole('button', { name: '发布' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ body: { published: true } }))

    fireEvent.click(within(panel).getByRole('button', { name: /谁能用/ }))
    const dialog = await screen.findByRole('dialog', { name: '谁能用「新表情」' })
    fireEvent.click(within(dialog).getByLabelText('只给选的人、部门、团队'))
    fireEvent.click(await within(dialog).findByLabelText('设计部'))
    fireEvent.click(within(dialog).getByLabelText('市场'))
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').at(-1)).toMatchObject({
      body: { everyone: false, audience: { userIds: [], departmentIds: ['d1'], teamIds: ['t1'] } },
    }))
  })

  it('a picture in a chat can be added to stickers from its menu', async () => {
    const calls = fakeServer({ 'GET /api/stickers': stickers(), 'POST /api/stickers/s1/saved': fav(cat) })
    setup(<MessageItem message={message()} grouped={false} members={members} active={false} onActivate={() => {}} />)
    hoverMessages()
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '添加到贴纸' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/stickers/s1/saved' }))
  })

  it('on a phone one button opens emoji and stickers, switched at the bottom of the panel (like Telegram)', async () => {
    stubViewport(true)
    fakeServer({ 'GET /api/stickers': stickers({ favorites: [fav(cat)] }) })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    expect(screen.queryByRole('button', { name: '贴纸' })).toBeNull()
    const button = screen.getByRole('button', { name: '表情和贴纸' })

    fireEvent.click(button)
    const emoji = screen.getByRole('dialog', { name: '插入表情' })
    fireEvent.click(within(emoji).getByRole('tab', { name: '贴纸' }))
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()
    const panel = await screen.findByRole('dialog', { name: '贴纸' })
    expect(within(panel).getByRole('tab', { name: '贴纸' }).getAttribute('aria-selected')).toBe('true')

    // 按钮再点一下关掉；再开是上次看的贴纸
    fireEvent.pointerDown(button)
    fireEvent.click(button)
    expect(screen.queryByRole('dialog', { name: '贴纸' })).toBeNull()
    fireEvent.click(button)
    fireEvent.click(within(await screen.findByRole('dialog', { name: '贴纸' })).getByRole('tab', { name: '表情' }))
    expect(screen.getByRole('dialog', { name: '插入表情' })).toBeTruthy()
  })

  it('phone: the panel and the keyboard take turns, like Telegram', async () => {
    stubViewport(true)
    fakeServer({ 'GET /api/stickers': stickers() })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const box = document.querySelector<HTMLTextAreaElement>('.composer-editor textarea')!
    box.focus()
    fireEvent.click(screen.getByRole('button', { name: '表情和贴纸' }))
    expect(screen.getByRole('dialog', { name: '插入表情' })).toBeTruthy()
    expect(document.activeElement).not.toBe(box)
    fireEvent.click(screen.getByRole('button', { name: '收起表情，打字' }))
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()
    expect(document.activeElement).toBe(box)
    fireEvent.click(screen.getByRole('button', { name: '表情和贴纸' }))
    act(() => box.focus())
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()
  })

  it('activity and layout helpers', () => {
    const t = i18n.t.bind(i18n)
    const item = { message: { id: 'm', seq: 1, preview: '😺', deleted: false, attachmentCount: 0, sticker: true } } as never
    expect(activityDetail(item, () => '', t)).toBe('贴纸 😺')

    expect(stickerLayout(1024, 512)).toEqual({ width: 512, height: 256 })
    expect(stickerLayout(100, 100)).toEqual({ width: 512, height: 512 })
    expect(stickerSize({ width: 512, height: 256 })).toEqual({ width: 160, height: 80 })
    expect(stickerSize({ width: 40, height: 40 })).toEqual({ width: 40, height: 40 })
    expect(moveToFront(['a', 'b', 'c'], new Set(['c']))).toEqual(['c', 'a', 'b'])
    expect(moveTo(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a'])
    expect(moveTo(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(moveTo(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
  })
})
