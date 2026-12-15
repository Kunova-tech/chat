import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { StickerPack } from '../api/stickers'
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
import { stickerLayout, stickerSize, swap } from './stickerImage'
import { send } from './sync'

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
const pack: StickerPack = { id: 'p1', name: '猫狗', ownerId: 'u2', mine: false, added: false, stickers: [cat, dog] }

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
      calls.push({ method, path, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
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
  })
  afterEach(() => vi.unstubAllGlobals())

  it('a sticker message shows the picture without a bubble and has no edit or copy', () => {
    setup(<MessageItem message={message({ senderId: 'u1' })} grouped={false} members={members} active={false} onActivate={() => {}} />)
    const img = screen.getByRole('img', { name: '贴纸 😺' })
    expect(img.getAttribute('src')).toBe(cat.url)
    expect(img.getAttribute('width')).toBe('160')
    expect(img.getAttribute('height')).toBe('80')
    expect(img.closest('.msg')!.className).toContain('is-bare')
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    const items = screen.getAllByRole('menuitem').map((b) => b.textContent)
    expect(items).not.toContain('编辑')
    expect(items).not.toContain('复制文字')
  })

  it('tapping someone else\'s sticker shows just that one and saves a copy into my first pack', async () => {
    const mine: StickerPack = { id: 'mp1', name: '收藏', ownerId: 'u1', mine: true, added: true, stickers: [] }
    const calls = fakeServer({
      'GET /api/stickers/packs': { packs: [mine] },
      'POST /api/stickers/s1/saved': { ...cat, id: 's9', packId: 'mp1' },
    })
    setup(<MessageItem message={message()} grouped={false} members={members} active={false} onActivate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '贴纸 😺' }))
    const dialog = await screen.findByRole('dialog', { name: '贴纸' })
    // 看不到他的包：没有包名，也没有包里别的贴纸
    expect(within(dialog).queryByText('猫狗')).toBeNull()
    expect(within(dialog).getAllByRole('img')).toHaveLength(1)
    expect(calls.some((c) => c.path === '/api/stickers/packs/p1')).toBe(false)
    const add = await within(dialog).findByRole('button', { name: '添加到我的贴纸' })
    await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false))
    fireEvent.click(add)
    await within(dialog).findByText('已添加到「收藏」')
    expect(calls.find((c) => c.method === 'POST')).toEqual({ method: 'POST', path: '/api/stickers/s1/saved', body: { packId: 'mp1' } })
    expect(within(dialog).getByRole('button', { name: '已在我的贴纸里' }).hasAttribute('disabled')).toBe(true)
  })

  it('without a pack of my own, saving makes 我的贴纸', async () => {
    const calls = fakeServer({ 'GET /api/stickers/packs': { packs: [] }, 'POST /api/stickers/s1/saved': { ...cat, id: 's9', packId: 'new' } })
    setup(<MessageItem message={message()} grouped={false} members={members} active={false} onActivate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '贴纸 😺' }))
    const dialog = await screen.findByRole('dialog', { name: '贴纸' })
    const add = within(dialog).getByRole('button', { name: '添加到我的贴纸' })
    await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false))
    fireEvent.click(add)
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ packName: '我的贴纸' }))
  })

  it('a sticker already in my packs says so instead of offering to add it', async () => {
    const mine: StickerPack = { id: 'mp1', name: '收藏', ownerId: 'u1', mine: true, added: true, stickers: [{ ...cat, id: 's9', packId: 'mp1' }] }
    fakeServer({ 'GET /api/stickers/packs': { packs: [mine] } })
    setup(<MessageItem message={message()} grouped={false} members={members} active={false} onActivate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '贴纸 😺' }))
    const dialog = await screen.findByRole('dialog', { name: '贴纸' })
    expect((await within(dialog).findByRole('button', { name: '已在我的贴纸里' })).hasAttribute('disabled')).toBe(true)
    expect(within(dialog).queryByRole('button', { name: '添加到我的贴纸' })).toBeNull()
  })

  it('a reply to a sticker quotes it as 贴纸 and its emoji', () => {
    const reply = message({ id: 'm2', body: '哈哈', sticker: null, replyToId: 'm1', replyTo: { id: 'm1', senderId: 'u2', body: '', deleted: false, sticker: cat } })
    setup(<MessageItem message={reply} grouped={false} members={members} active={false} onActivate={() => {}} />)
    expect(seenText(document.querySelector('.quote-body'))).toBe('贴纸 😺')
  })

  it('the composer panel lists my packs and sends a sticker on its own, keeping the typed text', async () => {
    fakeServer({ 'GET /api/stickers/packs': { packs: [{ ...pack, added: true }] } })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const input = screen.getByLabelText('发消息') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '还没发的字' } })

    fireEvent.click(screen.getByRole('button', { name: '贴纸' }))
    const panel = await screen.findByRole('dialog', { name: '贴纸' })
    // 没有最近用过的：直接看第一个包
    const cell = await within(panel).findByRole('button', { name: '贴纸 😺' })
    expect(within(panel).getByRole('tab', { name: '猫狗' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(cell)

    expect(send).toHaveBeenCalledWith('c1', { body: '', replyToId: null, sticker: cat })
    expect(screen.queryByRole('dialog', { name: '贴纸' })).toBeNull()
    expect(input.value).toBe('还没发的字')
    expect(useRecentStickers.getState().list.map((s) => s.id)).toEqual(['s1'])

    // 再打开：先看「最近用过」
    fireEvent.click(screen.getByRole('button', { name: '贴纸' }))
    const again = await screen.findByRole('dialog', { name: '贴纸' })
    expect(within(again).getByRole('tab', { name: '最近用过' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '贴纸' })).toBeNull()
  })

  it('on a phone one button opens emoji and stickers, switched at the bottom of the panel (like Telegram)', async () => {
    stubViewport(true)
    fakeServer({ 'GET /api/stickers/packs': { packs: [{ ...pack, added: true }] } })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    expect(screen.queryByRole('button', { name: '贴纸' })).toBeNull()
    const button = screen.getByRole('button', { name: '表情和贴纸' })

    fireEvent.click(button)
    const emoji = screen.getByRole('dialog', { name: '插入表情' })
    fireEvent.click(within(emoji).getByRole('tab', { name: '贴纸' }))
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()
    const stickers = await screen.findByRole('dialog', { name: '贴纸' })
    expect(within(stickers).getByRole('tab', { name: '贴纸' }).getAttribute('aria-selected')).toBe('true')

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
    fakeServer({ 'GET /api/stickers/packs': { packs: [{ ...pack, added: true }] } })
    setup(<Composer conversation={conversation} members={members} placeholder="发消息" />)
    const box = document.querySelector<HTMLTextAreaElement>('.composer-editor textarea')!
    box.focus()
    // 开面板：键盘收起（输入框失去焦点），按钮变成「回到键盘」
    fireEvent.click(screen.getByRole('button', { name: '表情和贴纸' }))
    expect(screen.getByRole('dialog', { name: '插入表情' })).toBeTruthy()
    expect(document.activeElement).not.toBe(box)
    // 点键盘按钮：面板关掉，输入框拿到焦点（键盘弹出来）
    fireEvent.click(screen.getByRole('button', { name: '收起表情，打字' }))
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()
    expect(document.activeElement).toBe(box)
    // 面板开着时直接点输入框也一样
    fireEvent.click(screen.getByRole('button', { name: '表情和贴纸' }))
    act(() => box.focus())
    expect(screen.queryByRole('dialog', { name: '插入表情' })).toBeNull()
  })

  it('activity and layout helpers', () => {
    const t = i18n.t.bind(i18n)
    const item = { message: { id: 'm', seq: 1, preview: '😺', deleted: false, attachmentCount: 0, sticker: true } } as never
    expect(activityDetail(item, () => '', t)).toBe('贴纸 😺')

    expect(stickerLayout(1024, 512, false)).toEqual({ width: 512, height: 256, pad: 0, drawWidth: 512, drawHeight: 256 })
    expect(stickerLayout(100, 100, true)).toEqual({ width: 512, height: 512, pad: 12, drawWidth: 488, drawHeight: 488 })
    expect(stickerSize({ width: 512, height: 256 })).toEqual({ width: 160, height: 80 })
    expect(stickerSize({ width: 40, height: 40 })).toEqual({ width: 40, height: 40 })
    expect(swap(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
    expect(swap(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
  })
})
