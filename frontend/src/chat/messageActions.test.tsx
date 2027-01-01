import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { ApiError } from '../api/client'
import { useEditHistory, type EditVersion } from '../api/conversations'
import type { Message } from '../api/types'
import i18n from '../i18n'
import { copyText } from '../lib/clipboard'
import { stubViewport } from '../test/media'
import { closeTopmost } from '../native/backStack'
import { DOUBLE_TAP_WAIT_MS } from './useBubbleTap'
import { MessageItem } from './MessageItem'
import type { MemberMap } from './names'
import { useEditDraft } from './editDraft'
import { reloadQuickEmoji } from './quickEmoji'
import { useReplyDraft } from './replyDraft'
import { hideForMe, recall, toggleReaction } from './sync'
import { hoverMessages, pass, rest } from '../test/messageTools'

vi.mock('../lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))
// 编辑记录：不发请求，给一份固定的（现在、原文）
const { history } = vi.hoisted(() => ({
  history: (versions: EditVersion[], complete = true) =>
    ({ data: { messageId: 'm1', versions, complete }, isLoading: false, error: null }) as unknown as ReturnType<typeof useEditHistory>,
}))
vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  useEditHistory: vi.fn(() =>
    history([
      { body: '第二版', writtenAt: new Date(2026, 11, 7, 20, 25).toISOString() },
      { body: '第一版', writtenAt: new Date(2026, 11, 7, 20, 20).toISOString() },
    ]),
  ),
}))
vi.mock('./sync', () => ({
  toggleReaction: vi.fn(async () => {}),
  edit: vi.fn(async () => {}),
  recall: vi.fn(async () => {}),
  hideForMe: vi.fn(async () => {}),
}))

// jsdom 没有 showModal：补一个，行为和浏览器一样（加 open、关的时候发 close 事件、焦点回到打开前的元素）
const opener = new WeakMap<HTMLDialogElement, Element | null>()
beforeEach(() => {
  localStorage.removeItem('chat:quick-emoji')
  reloadQuickEmoji()
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    opener.set(this, document.activeElement)
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    const back = opener.get(this)
    if (back instanceof HTMLElement) back.focus()
    this.dispatchEvent(new Event('close'))
  }
})

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])
for (let i = 3; i <= 14; i++) members.set(`u${i}`, { displayName: `同事${i}`, avatarUrl: null })

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    seq: 1,
    updatedSeq: 1,
    senderId: 'u1',
    clientMsgId: 'x1',
    body: '你好，世界',
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-07T09:45:00Z',
    systemEvent: null,
    ...patch,
  }) as Message

/** 画一条消息。hover：鼠标移上去（工具栏这时才挂上）；测「没移上去」时传 false */
function show(m: Message, canReply = true, hover = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  const result = render(
    <QueryClientProvider client={client}>
      <MessageItem message={m} grouped={false} members={members} active={false} onActivate={() => {}} canReply={canReply} />
    </QueryClientProvider>,
  )
  if (hover) hoverMessages()
  return result
}

const menuNames = () => screen.getAllByRole('menuitem').map((b) => b.textContent)
const openMenu = () => {
  hoverMessages()
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
}
const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }] })

describe('message actions: desktop toolbar and menu', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('toolbar: six quick emoji, a plus for more and a more button, each with a name', () => {
    show(message({ senderId: 'u2' }))
    const bar = screen.getByRole('toolbar', { name: '消息操作' })
    const names = within(bar)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['👍', '❤️', '😆', '😮', '😢', '😡', '加表情', '回复', '更多'])
  })

  it('quick emoji: one I picked from the full panel takes the last place, marked, and one click removes it', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '😂', userIds: ['u2'] }, { emoji: '👌', userIds: ['u1', 'u2'] }] }))
    const bar = screen.getByRole('toolbar', { name: '消息操作' })
    const buttons = within(bar).getAllByRole('button')
    expect(buttons.slice(0, 7).map((b) => b.getAttribute('aria-label'))).toEqual(['👍', '❤️', '😆', '😮', '😢', '👌', '加表情'])
    expect(buttons[5]).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(buttons[5])
    expect(toggleReaction).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }), '👌', 'u1')
  })

  it('an emoji picked from the full panel comes first in the quick row of the next message', () => {
    const first = show(message({ senderId: 'u2' }))
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    fireEvent.click(screen.getAllByRole('button', { name: '🎉' })[0])
    first.unmount()
    show(message({ id: 'm2', senderId: 'u2' }))
    const names = within(screen.getByRole('toolbar', { name: '消息操作' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names.slice(0, 7)).toEqual(['🎉', '👍', '❤️', '😆', '😮', '😢', '加表情'])
  })

  it('quick emoji: the row does not reorder under the mouse, only after the toolbar has been away', () => {
    const quick = () => within(screen.getByRole('toolbar', { name: '消息操作' })).getAllByRole('button').slice(0, 6).map((b) => b.getAttribute('aria-label'))
    show(message({ senderId: 'u2' }))
    fireEvent.click(screen.getByRole('button', { name: '😡' }))
    expect(quick()).toEqual(['👍', '❤️', '😆', '😮', '😢', '😡'])
    vi.useFakeTimers()
    fireEvent.pointerOut(document.querySelector('.msg-bubble-wrap')!)
    act(() => vi.advanceTimersByTime(1000))
    vi.useRealTimers()
    hoverMessages()
    expect(quick()).toEqual(['😡', '👍', '❤️', '😆', '😮', '😢'])
  })

  it('quick emoji: joining a colleague’s reaction counts as using it, taking mine back does not', async () => {
    const first = show(message({ senderId: 'u2', reactions: [{ emoji: '🚀', userIds: ['u2'] }, { emoji: '🔥', userIds: ['u1', 'u2'] }] }))
    fireEvent.click(screen.getByRole('button', { name: /回应了 🔥/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /回应了 🚀/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /回应了 🚀/ }))
    expect(toggleReaction).toHaveBeenCalledTimes(2)
    first.unmount()
    show(message({ id: 'm2', senderId: 'u2' }))
    const names = within(screen.getByRole('toolbar', { name: '消息操作' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names.slice(0, 6)).toEqual(['🚀', '👍', '❤️', '😆', '😮', '😢'])
  })

  it('toolbar: only there while the mouse is on the bubble, not the empty space beside it (thousands of messages would each carry one)', () => {
    show(message({ senderId: 'u2' }), true, false)
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
    const row = document.getElementById('msg-m1')!
    rest([row])
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
    const bubble = row.querySelector('.msg-bubble-wrap')!
    rest([bubble])
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
    // 离开后多留一小会儿，来得及斜着移到工具栏上；回来就不收
    vi.useFakeTimers()
    fireEvent.pointerOut(bubble)
    act(() => vi.advanceTimersByTime(300))
    fireEvent.pointerOver(bubble)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
    fireEvent.pointerOut(bubble)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
    vi.useRealTimers()
  })

  it('toolbar: touching another message hides the lingering one right away', () => {
    show(message({ senderId: 'u2' }))
    show(message({ id: 'm2', senderId: 'u2' }), true, false)
    fireEvent.pointerOut(document.querySelector('#msg-m1 .msg-bubble-wrap')!)
    expect(document.querySelector('#msg-m1 .msg-tools')).not.toBeNull()
    const other = document.querySelector('#msg-m2 .msg-bubble-wrap')!
    fireEvent.pointerOver(other)
    expect(document.querySelector('#msg-m1 .msg-tools')).toBeNull()
    rest([other])
    expect(document.querySelector('#msg-m2 .msg-tools')).not.toBeNull()
  })

  it('toolbar: does not pop up while the mouse only passes over (it would cover the link in the message above)', () => {
    show(message({ senderId: 'u2' }), true, false)
    const bubble = document.querySelector('.msg-bubble-wrap')!
    vi.useFakeTimers()
    fireEvent.pointerOver(bubble)
    // 一路在动：每动一下都重新数
    for (let i = 0; i < 6; i++) {
      pass(60)
      fireEvent.pointerMove(bubble)
    }
    expect(screen.queryByRole('toolbar')).toBeNull()
    fireEvent.pointerOut(bubble)
    pass(1000)
    expect(screen.queryByRole('toolbar')).toBeNull()
    fireEvent.pointerOver(bubble)
    pass(100)
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('toolbar: stays while its more menu is open, even after the mouse leaves', () => {
    show(message({ senderId: 'u2' }))
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.pointerOut(document.querySelector('#msg-m1 .msg-bubble-wrap')!)
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
    expect(screen.getByRole('menu', { name: '消息操作' })).toBeInTheDocument()
  })

  it('toolbar: gone after using its menu, even though the browser never says the mouse left the bubble', () => {
    show(message({ senderId: 'u2' }))
    const body = document.querySelector('.msg-body')!
    fireEvent.contextMenu(body, { clientX: 300, clientY: 400 })
    fireEvent.click(screen.getByRole('menuitem', { name: '回复' }))
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
    vi.useFakeTimers()
    // 菜单在鼠标底下没了，鼠标接着在页面别的地方动
    fireEvent.pointerOver(document.body, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(200))
    fireEvent.pointerOver(document.body, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(250))
    vi.useRealTimers()
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
  })

  it('toolbar: Esc closing a menu opened with the mouse hands the focus back without leaving the toolbar on', () => {
    show(message({ senderId: 'u2' }))
    const more = screen.getByRole('button', { name: '更多' })
    fireEvent.pointerDown(more, { pointerType: 'mouse' })
    fireEvent.click(more)
    vi.useFakeTimers()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.pointerOut(document.querySelector('.msg-bubble-wrap')!)
    act(() => vi.advanceTimersByTime(1000))
    vi.useRealTimers()
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
  })

  it('keyboard: Esc closing the more menu goes back to its button, the toolbar stays', () => {
    show(message({ senderId: 'u2' }), true, false)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => screen.getByRole('button', { name: '消息操作' }).focus())
    const more = screen.getByRole('button', { name: '更多' })
    act(() => more.focus())
    fireEvent.click(more)
    expect(more).not.toHaveFocus()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(more).toBeInTheDocument()
    expect(more).toHaveFocus()
  })

  it.each(['转发', '删除'])('keyboard: leaving the %s dialog goes back to this message, the toolbar is there again', async (name) => {
    show(message(), true, false)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => screen.getByRole('button', { name: '消息操作' }).focus())
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name }))
    // 浏览器打开弹窗时焦点进到里面，工具条跟着收掉
    const dialog = screen.getByRole('dialog')
    act(() => within(dialog).getAllByRole('button')[0].focus())
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
    fireEvent(dialog, new Event('close'))
    act(() => (document.activeElement as HTMLElement).blur())
    await waitFor(() => expect(screen.getByRole('button', { name: '消息操作' })).toHaveFocus())
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
  })

  it('mouse: leaving a dialog does not bring the toolbar back', async () => {
    show(message(), true, false)
    hoverMessages()
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), { pointerType: 'mouse' })
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '转发' }))
    fireEvent.pointerOut(document.querySelector('.msg-bubble-wrap')!)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent(screen.getByRole('dialog'), new Event('close'))
    await new Promise((r) => setTimeout(r, 500))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
  })

  it('more menu: stays when the list moves by itself (a new message came); my own wheel closes it', () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    show(message({ senderId: 'u2' }))
    fireEvent.click(screen.getByRole('button', { name: '更多' }))
    const menu = screen.getByRole('menu', { name: '消息操作' })
    // 点开之前滚的那一下还有余劲
    fireEvent.wheel(document.body)
    expect(menu).toBeInTheDocument()
    now += 1000
    // 别人发来消息，列表自己滚到最下面
    fireEvent.scroll(window)
    expect(menu).toBeInTheDocument()
    fireEvent.wheel(menu)
    expect(menu).toBeInTheDocument()
    fireEvent.wheel(document.body)
    expect(screen.queryByRole('menu', { name: '消息操作' })).toBeNull()
    vi.restoreAllMocks()
  })

  it('emoji panel: stays when the list moves by itself; my own wheel outside it closes it', () => {
    show(message({ senderId: 'u2' }))
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    const panel = document.querySelector('.emoji-picker')!
    fireEvent.scroll(window)
    fireEvent.wheel(panel)
    expect(panel).toBeInTheDocument()
    fireEvent.wheel(document.body)
    expect(document.querySelector('.emoji-picker')).toBeNull()
  })

  it('keyboard: one hidden stop per message; focusing it brings the toolbar, Enter goes into it', () => {
    show(message({ senderId: 'u2' }), true, false)
    const entry = screen.getByRole('button', { name: '消息操作' })
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => entry.focus())
    const bar = screen.getByRole('toolbar', { name: '消息操作' })
    fireEvent.click(entry)
    expect(within(bar).getByRole('button', { name: '👍' })).toHaveFocus()
    // 焦点离开这一条，工具栏收掉
    act(() => (document.activeElement as HTMLElement).blur())
    expect(screen.queryByRole('toolbar', { name: '消息操作' })).toBeNull()
  })

  it('toolbar: no reply button when replying is not possible', () => {
    show(message({ senderId: 'u2' }), false)
    const bar = screen.getByRole('toolbar', { name: '消息操作' })
    expect(within(bar).queryByRole('button', { name: '回复' })).toBeNull()
  })

  it('toolbar reply: one click starts a reply to this message', () => {
    const m = message({ id: 'm9', senderId: 'u2' })
    show(m)
    const bar = screen.getByRole('toolbar', { name: '消息操作' })
    fireEvent.click(within(bar).getByRole('button', { name: '回复' }))
    expect(useReplyDraft.getState().byConversation.c1).toEqual(m)
  })

  it('quick emoji: one click toggles my reaction', () => {
    const m = message({ senderId: 'u2' })
    show(m)
    fireEvent.click(screen.getByRole('button', { name: '👍' }))
    expect(toggleReaction).toHaveBeenCalledWith(m, '👍', 'u1')
  })

  it('right-click menu: quick emoji on top (like Teams), one click reacts and closes the menu', () => {
    const m = message({ senderId: 'u2' })
    const { container } = show(m)
    fireEvent.contextMenu(container.querySelector('.msg-body')!, { clientX: 300, clientY: 400 })
    const menu = screen.getByRole('menu', { name: '消息操作' })
    const row = within(menu).getByRole('group', { name: '加表情' })
    expect(within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label')))
      .toEqual(['👍', '❤️', '😆', '😮', '😢', '😡', '加表情'])
    fireEvent.click(within(row).getByRole('button', { name: '😆' }))
    expect(toggleReaction).toHaveBeenCalledWith(m, '😆', 'u1')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('right-click menu: plus closes the menu and opens the full emoji panel', () => {
    const m = message({ senderId: 'u2' })
    const { container } = show(m)
    fireEvent.contextMenu(container.querySelector('.msg-body')!, { clientX: 300, clientY: 400 })
    const row = within(screen.getByRole('menu')).getByRole('group', { name: '加表情' })
    fireEvent.click(within(row).getByRole('button', { name: '加表情' }))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: '🎉' })[0])
    expect(toggleReaction).toHaveBeenCalledWith(m, '🎉', 'u1')
  })

  it('plus: opens the full emoji panel and picking one reacts', () => {
    const m = message({ senderId: 'u2' })
    show(m)
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    fireEvent.click(screen.getAllByRole('button', { name: '🎉' })[0])
    expect(toggleReaction).toHaveBeenCalledWith(m, '🎉', 'u1')
  })

  it('menu items: my own text message has reply, copy, edit and delete in that order', () => {
    show(message())
    openMenu()
    expect(menuNames()).toEqual(['回复', '复制', '转发', '多选', '置顶到聊天顶部', '编辑', '删除'])
  })

  it('menu items: someone else’s message has no edit, but can still be deleted (for me)', () => {
    show(message({ senderId: 'u2' }))
    openMenu()
    expect(menuNames()).toEqual(['回复', '复制', '转发', '多选', '置顶到聊天顶部', '标为未读', '删除'])
  })

  it('menu items: attachment only has no copy and no edit', () => {
    show(
      message({
        body: '',
        attachments: [{ id: 'a1', fileName: 'x.pdf', mimeType: 'application/pdf', size: 3, width: null, height: null, image: false, thumbnail: false }],
      }),
    )
    openMenu()
    expect(menuNames()).toEqual(['回复', '存到我的文件', '转发', '多选', '置顶到聊天顶部', '删除'])
  })

  it('menu items: no reply when replying is not possible', () => {
    show(message({ senderId: 'u2' }), false)
    openMenu()
    expect(menuNames()).toEqual(['复制', '转发', '多选', '标为未读', '删除'])
  })

  it('reply: starts a reply to this message', () => {
    const m = message({ senderId: 'u2' })
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '回复' }))
    expect(useReplyDraft.getState().byConversation.c1).toEqual(m)
  })

  it('copy: copies the plain text through lib/clipboard and says 已复制', async () => {
    show(message({ senderId: 'u2' }))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '复制' }))
    await waitFor(() => expect(copyText).toHaveBeenCalledWith('你好，世界'))
    expect(await screen.findByText('已复制')).toBeInTheDocument()
  })

  const picture = (patch: Partial<Message> = {}) =>
    message({
      senderId: 'u2',
      body: '',
      attachments: [
        { id: 'p1', fileName: 'a.png', mimeType: 'image/png', size: 3, width: 10, height: 10, image: true, thumbnail: true },
        { id: 'p2', fileName: 'b.png', mimeType: 'image/png', size: 3, width: 10, height: 10, image: true, thumbnail: true },
      ],
      ...patch,
    })

  it('picture message: has 复制图片 instead of 复制', () => {
    show(picture())
    openMenu()
    expect(menuNames()).toEqual(['回复', '复制图片', '下载', '全部下载（2 个）', '全部存到我的文件（2 个）', '添加到贴纸', '转发', '多选', '置顶到聊天顶部', '标为未读', '删除'])
  })

  it('save to My files: the picture I right-clicked, or all of them; says how many fitted when space runs out', async () => {
    const saved: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      if (path !== '/api/drive/saved') return new Response(null, { status: 204 })
      const id = JSON.parse(String(init?.body)).attachmentId as string
      if (saved.length >= 2) return Response.json({ code: 'drive_full' }, { status: 409 })
      saved.push(id)
      return Response.json({ id: 'd1' }, { status: 201 })
    }))
    show(picture())
    const second = screen.getByRole('button', { name: '查看大图：b.png' })
    fireEvent.contextMenu(second.querySelector('img')!, { clientX: 50, clientY: 50 })
    fireEvent.click(screen.getByRole('menuitem', { name: '存到我的文件' }))
    expect(await screen.findByText('已存到「我的文件」')).toBeInTheDocument()
    expect(saved).toEqual(['p2'])
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '全部存到我的文件（2 个）' }))
    expect(await screen.findByText(/存了 1 个，还有 1 个没存上：空间不够了/)).toBeInTheDocument()
    expect(saved).toEqual(['p2', 'p1'])
  })

  it('right-click on a file card: our menu, for that file and not the picture next to it', () => {
    const hrefs: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute('href') ?? '')
    })
    const doc = { id: 'f1', fileName: '合同.pdf', mimeType: 'application/pdf', size: 3, width: null, height: null, image: false, thumbnail: false }
    show(picture({ attachments: [...picture().attachments, doc] }))
    expect(fireEvent.contextMenu(screen.getByText('合同.pdf'), { clientX: 50, clientY: 50 })).toBe(false)
    expect(menuNames()).toContain('存到我的文件')
    fireEvent.click(screen.getByRole('menuitem', { name: '下载' }))
    expect(hrefs).toEqual(['/api/files/f1?download=true'])
    click.mockRestore()
  })

  it('save to My files: a single document too, but not a voice message', () => {
    const doc = { id: 'f1', fileName: '合同.pdf', mimeType: 'application/pdf', size: 3, width: null, height: null, image: false, thumbnail: false }
    const { unmount } = show(picture({ attachments: [doc] }))
    openMenu()
    expect(menuNames()).toContain('存到我的文件')
    unmount()
    show(picture({ attachments: [{ ...doc, fileName: 'v.webm', mimeType: 'audio/webm', durationMs: 900 }] }))
    openMenu()
    expect(menuNames()).not.toContain('存到我的文件')
  })

  it('download: the picture I right-clicked, or all of them as one zip', () => {
    const hrefs: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute('href') ?? '')
    })
    show(picture())
    const second = screen.getByRole('button', { name: '查看大图：b.png' })
    fireEvent.contextMenu(second.querySelector('img')!, { clientX: 50, clientY: 50 })
    fireEvent.click(screen.getByRole('menuitem', { name: '下载' }))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '全部下载（2 个）' }))
    expect(hrefs).toEqual(['/api/files/p2?download=true', '/api/files/zip?ids=p1&ids=p2'])
    click.mockRestore()
  })

  it('add to stickers: a GIF from the chat goes into my favorites as it is', async () => {
    const gif = new Blob(['GIF89a'], { type: 'image/gif' })
    const paths: string[] = []
    let uploaded: unknown = null
    document.cookie = 'XSRF-TOKEN=test'
    vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit = {}) => {
      paths.push(`${init.method ?? 'GET'} ${path}`)
      if (path === '/api/files/g1') return new Response(gif, { headers: { 'Content-Type': 'image/gif' } })
      if (path === '/api/stickers/favorites') {
        uploaded = (init.body as FormData).get('file')
        return new Response(JSON.stringify({ id: 's1' }), { status: 201, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ favorites: [], company: [], canEdit: false }), { headers: { 'Content-Type': 'application/json' } })
    }))
    show(picture({ attachments: [{ id: 'g1', fileName: 'a.gif', mimeType: 'image/gif', size: 6, width: 10, height: 10, image: true, thumbnail: true }] }))
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '添加到贴纸' }))
    await screen.findByText('已添加到贴纸的「收藏」')
    expect(paths).toContain('POST /api/stickers/favorites')
    expect((uploaded as File).type).toBe('image/gif')
    vi.unstubAllGlobals()
  })

  it('copy image: writes the first picture to the clipboard as PNG and says 图片已复制', async () => {
    const png = new Blob(['x'], { type: 'image/png' })
    const write = vi.fn(async (items: { types: string[]; data: Record<string, Promise<Blob>> }[]) => {
      expect(items[0].types).toEqual(['image/png'])
      expect(await items[0].data['image/png']).toBe(png)
    })
    vi.stubGlobal('ClipboardItem', class {
      types: string[]
      data: Record<string, Promise<Blob>>
      constructor(data: Record<string, Promise<Blob>>) {
        this.data = data
        this.types = Object.keys(data)
      }
    })
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write } })
    const fetchMock = vi.fn(async () => new Response(png))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(Response.prototype, 'blob').mockResolvedValue(png)
    show(picture())
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '复制图片' }))
    expect(await screen.findByText('图片已复制')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/files/p1', { credentials: 'same-origin' })
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('copy image: right-clicking the second picture of an album copies that one, not the first', async () => {
    const png = new Blob(['x'], { type: 'image/png' })
    vi.stubGlobal('ClipboardItem', class {
      data: Record<string, Promise<Blob>>
      constructor(data: Record<string, Promise<Blob>>) {
        this.data = data
      }
    })
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write: vi.fn(async () => {}) } })
    const fetchMock = vi.fn(async () => new Response(png))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(Response.prototype, 'blob').mockResolvedValue(png)
    show(picture())
    const second = screen.getByRole('button', { name: '查看大图：b.png' })
    fireEvent.contextMenu(second.querySelector('img')!, { clientX: 50, clientY: 50 })
    fireEvent.click(screen.getByRole('menuitem', { name: '复制图片' }))
    expect(await screen.findByText('图片已复制')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/files/p2', { credentials: 'same-origin' })
  })

  it('right-click on a picture gives its menu even while some text elsewhere is selected', () => {
    show(picture({ body: '看图' }))
    window.getSelection()!.selectAllChildren(screen.getByText('看图'))
    const second = screen.getByRole('button', { name: '查看大图：b.png' })
    expect(fireEvent.contextMenu(second.querySelector('img')!, { clientX: 50, clientY: 50 })).toBe(false)
    expect(menuNames()).toContain('复制图片')
    window.getSelection()!.removeAllRanges()
  })

  it('right-click inside the big picture does not open this message’s menu behind it', () => {
    HTMLElement.prototype.scrollTo ??= () => {}
    show(picture())
    fireEvent.click(screen.getByRole('button', { name: '查看大图：b.png' }))
    const viewer = document.querySelector<HTMLElement>('dialog.viewer')!
    fireEvent.contextMenu(viewer.querySelector('.viewer-slide.is-current img')!, { clientX: 50, clientY: 50 })
    const menus = screen.getAllByRole('menu')
    expect(menus).toHaveLength(1)
    expect(viewer.contains(menus[0])).toBe(true)
  })

  it('copy image: where the browser can’t write images (not https), says why', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    show(picture())
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '复制图片' }))
    expect(await screen.findByText('这个地址不是 https，浏览器不让复制图片')).toBeInTheDocument()
  })

  it('delete my own message: asks first, can recall for everyone', async () => {
    const m = message()
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    expect(recall).not.toHaveBeenCalled()
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    fireEvent.click(within(box).getByRole('button', { name: '为所有人撤回' }))
    await waitFor(() => expect(recall).toHaveBeenCalledWith(m))
    expect(hideForMe).not.toHaveBeenCalled()
  })

  it('delete my own message: or only for me', async () => {
    const m = message()
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    fireEvent.click(within(box).getByRole('button', { name: '只对我删除' }))
    await waitFor(() => expect(hideForMe).toHaveBeenCalledWith([m]))
    expect(recall).not.toHaveBeenCalled()
  })

  it('delete my own message past the recall deadline: only for me, no recall button', async () => {
    const m = message({ recallableUntil: new Date(Date.now() - 60_000).toISOString() })
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    expect(within(box).queryByRole('button', { name: '为所有人撤回' })).not.toBeInTheDocument()
    fireEvent.click(within(box).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(hideForMe).toHaveBeenCalledWith([m]))
    expect(recall).not.toHaveBeenCalled()
  })

  it('recall rejected with 409 recall_expired (stuck right at the deadline): the dialog stays and says why', async () => {
    vi.mocked(recall).mockRejectedValueOnce(new ApiError(409, 'recall_expired'))
    const m = message({ recallableUntil: new Date(Date.now() + 60_000).toISOString() })
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    fireEvent.click(within(box).getByRole('button', { name: '为所有人撤回' }))
    expect(await within(box).findByText('消息发出超过 24 小时，不能再撤回了。')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '删除这条消息？' })).toBeInTheDocument()
  })

  it('delete someone else’s message: only for me, no recall button', async () => {
    const m = message({ senderId: 'u2' })
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }))
    const box = await screen.findByRole('dialog', { name: '删除这条消息？' })
    expect(within(box).queryByRole('button', { name: '为所有人撤回' })).not.toBeInTheDocument()
    expect(within(box).getByText(/其他人仍能看到/)).toBeInTheDocument()
    fireEvent.click(within(box).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(hideForMe).toHaveBeenCalledWith([m]))
  })

  it('keyboard: arrows move through the menu, Esc closes it and focus goes back to the more button', () => {
    show(message())
    openMenu()
    const items = screen.getAllByRole('menuitem')
    expect(items[0]).toHaveFocus()
    fireEvent.keyDown(items[0], { key: 'ArrowDown' })
    expect(items[1]).toHaveFocus()
    fireEvent.keyDown(items[1], { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '更多' })).toHaveFocus()
  })

  it('plus: after picking from the full panel focus goes back to the plus button', () => {
    show(message({ senderId: 'u2' }))
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    fireEvent.click(screen.getAllByRole('button', { name: '🎉' })[0])
    expect(screen.getByRole('button', { name: '加表情' })).toHaveFocus()
  })

  it('edited: a small 「编辑于 昨天 20:25」 under the bubble (not inside it), clicking opens the edit history', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 8, 21, 0))
    try {
      const editedAt = new Date(2026, 11, 7, 20, 25).toISOString()
      const { container } = show(message({ editedAt }))
      const label = screen.getByRole('button', { name: '编辑于 昨天 20:25，查看编辑记录' })
      expect(label).toHaveClass('msg-edited')
      expect(label.closest('.msg-foot')).not.toBeNull()
      expect(container.querySelector('.msg-body .msg-edited')).toBeNull()
      expect(label).toHaveTextContent('编辑于 昨天 20:25')
      expect(label).toHaveAttribute('title', '查看编辑记录')
      expect(label.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      expect(label.querySelector('time')).toHaveAttribute('dateTime', editedAt)
      fireEvent.click(label)
      const dialog = screen.getByRole('dialog', { name: '编辑记录' })
      // 一页一版：先看现在的，往后翻是原文，到头就不动了；键盘左右键也能翻
      const page = () => within(dialog).getAllByRole('article').map((el) => el.textContent)
      const now = ['现在 · 编辑于 昨天 20:25第二版']
      const original = ['原文 · 发送于 昨天 20:20第一版']
      expect(page()).toEqual(now)
      expect(within(dialog).getByText('1 / 2')).toBeInTheDocument()
      const older = within(dialog).getByRole('button', { name: '更早一版' })
      fireEvent.click(older)
      expect(page()).toEqual(original)
      expect(older).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(older)
      expect(page()).toEqual(original)
      fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
      expect(page()).toEqual(now)
      // 关掉再打开：从现在这一版看起
      fireEvent.click(older)
      fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
      fireEvent.click(label)
      expect(page()).toEqual(now)
      expect(useEditHistory).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'm1' }), true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('edit history: says when earlier versions were not kept', () => {
    vi.mocked(useEditHistory).mockReturnValueOnce(history([{ body: '改过', writtenAt: '2026-12-07T09:50:00Z' }], false))
    show(message({ editedAt: '2026-12-07T09:50:00Z' }))
    fireEvent.click(screen.getByRole('button', { name: /查看编辑记录/ }))
    expect(screen.getByText('更早的版本没有记录（这个功能上线前改的）。')).toBeInTheDocument()
    // 只有一版：没有翻页
    expect(screen.queryByRole('button', { name: '更早一版' })).not.toBeInTheDocument()
  })

  it('edit: moves editing to the composer and marks this message as being edited', () => {
    const m = message()
    show(m)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
    expect(useEditDraft.getState().byConversation.c1).toEqual(m)
    // 列表里没有编辑框了，气泡加框、下面写「正在编辑」
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(document.querySelector('.msg')).toHaveClass('is-editing')
    expect(screen.getByText('正在编辑')).toBeInTheDocument()
    act(() => useEditDraft.getState().set('c1', undefined))
    expect(screen.queryByText('正在编辑')).not.toBeInTheDocument()
  })

  it('keyboard: Esc closes the full emoji panel too', () => {
    show(message())
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    expect(screen.getByRole('group', { name: '加表情' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getAllByRole('button', { name: '🎉' })[0], { key: 'Escape' })
    expect(screen.queryByRole('group', { name: '加表情' })).not.toBeInTheDocument()
  })
})

describe('message actions: reaction tags', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('tag: shows emoji and count, mine is highlighted, names who reacted for screen readers', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '👍', userIds: ['u1', 'u2'] }] }))
    const tag = screen.getByRole('button', { name: /回应了 👍/ })
    expect(tag).toHaveAttribute('aria-pressed', 'true')
    expect(tag).toHaveAccessibleName(/你、王芳 回应了 👍/)
    expect(tag).not.toHaveAttribute('title')
  })

  it('tag: more than ten people end with 等 N 人 in the spoken name', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `u${i + 3}`)
    show(message({ reactions: [{ emoji: '❤️', userIds: ids }] }))
    const name = screen.getByRole('button', { name: /回应了 ❤️/ }).textContent!
    expect(name).toContain('同事3、')
    expect(name).toContain('同事12')
    expect(name).not.toContain('同事13')
    expect(name).toContain('等 12 人')
  })

  it('tag: hovering shows a card with everyone who reacted, and it stays while the mouse is on it', () => {
    vi.useFakeTimers()
    try {
      const ids = Array.from({ length: 12 }, (_, i) => `u${i + 3}`)
      show(message({ reactions: [{ emoji: '❤️', userIds: ['u1', ...ids] }] }))
      const tag = screen.getByRole('button', { name: /回应了 ❤️/ })
      fireEvent.mouseEnter(tag)
      expect(document.querySelector('.reactors-card')).toBeNull()
      act(() => void vi.advanceTimersByTime(300))
      const card = document.querySelector<HTMLElement>('.reactors-card')!
      expect(card.querySelector('.reactors-head')).toHaveTextContent('13')
      const rows = [...card.querySelectorAll('li')].map((li) => li.textContent)
      expect(rows).toHaveLength(13)
      expect(rows[0]).toContain('你')
      expect(rows[12]).toContain('同事14')
      fireEvent.mouseLeave(tag)
      fireEvent.mouseEnter(card)
      act(() => void vi.advanceTimersByTime(500))
      expect(document.querySelector('.reactors-card')).not.toBeNull()
      fireEvent.mouseLeave(card)
      act(() => void vi.advanceTimersByTime(150))
      expect(document.querySelector('.reactors-card')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tag: clicking toggles my reaction', () => {
    const m = message({ senderId: 'u2', reactions: [{ emoji: '😮', userIds: ['u2'] }] })
    show(m)
    fireEvent.click(screen.getByRole('button', { name: /回应了 😮/ }))
    expect(toggleReaction).toHaveBeenCalledWith(m, '😮', 'u1')
  })
})

describe('message actions: phone', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
    vi.clearAllMocks()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const body = () => document.querySelector<HTMLElement>('.msg-body')!

  const finger = { pointerType: 'touch' }
  const mouse = { pointerType: 'mouse' }
  /** 手指点一下：和手机浏览器一样，先有按下、碰到，再有 click */
  const tap = (el: Element) => {
    fireEvent.pointerOver(el, finger)
    fireEvent.pointerDown(el, finger)
    fireEvent.touchStart(el, touch(100, 100))
    fireEvent.touchEnd(el)
    fireEvent.pointerUp(el, finger)
    fireEvent.click(el)
  }
  /** 点一下，再等到确定不是双击 */
  const single = (el: Element) => {
    tap(el)
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_WAIT_MS))
  }
  const layer = () => screen.queryByRole('dialog', { name: '消息操作' })
  /** 双击弹出的那条表情 */
  const bar = () => document.querySelector<HTMLElement>('.msg-react-bar')

  it('no hover toolbar for a finger', () => {
    show(message({ senderId: 'u2' }), true, false)
    rest([document.querySelector('.msg-bubble-wrap')!], finger)
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('one tap on the bubble opens the emoji row and the menu, same as a long press', () => {
    show(message({ senderId: 'u2' }), true, false)
    single(body())
    expect(within(layer()!).getAllByRole('button', { name: /^(👍|❤️|😆|😮|😢|😡)$/ })).toHaveLength(6)
    expect(within(layer()!).getAllByRole('menuitem').map((b) => b.textContent)).toContain('回复')
  })

  it('tap: a quick second tap does not pick what just appeared under the finger or close it again', () => {
    show(message({ senderId: 'u2' }), true, false)
    single(body())
    const press = () => {
      const button = within(layer()!).getByRole('button', { name: '👍' })
      fireEvent.pointerDown(button, finger)
      fireEvent.pointerUp(button, finger)
      fireEvent.click(button, { detail: 1 })
    }
    act(() => void vi.advanceTimersByTime(120))
    press()
    expect(toggleReaction).not.toHaveBeenCalled()
    expect(layer()).not.toBeNull()
    act(() => void vi.advanceTimersByTime(400))
    press()
    expect(toggleReaction).toHaveBeenCalledTimes(1)
  })

  it('tap while typing only puts the keyboard away; the next one opens it', () => {
    show(message({ senderId: 'u2' }), true, false)
    const box = document.createElement('textarea')
    document.body.append(box)
    box.focus()
    single(body())
    expect(layer()).toBeNull()
    box.blur()
    single(body())
    expect(layer()).not.toBeNull()
    box.remove()
  })

  it('Android: the keyboard was put away with the back gesture, the box still has the focus: one tap is enough', () => {
    const view = { width: 390, height: 800, scale: 1 }
    vi.stubGlobal('visualViewport', view)
    show(message({ senderId: 'u2' }), true, false)
    const box = document.createElement('textarea')
    document.body.append(box)
    // 点输入框的时候还没有键盘
    fireEvent.pointerDown(box, finger)
    box.focus()
    view.height = 480
    single(body())
    expect(layer()).toBeNull()
    view.height = 800
    expect(box).toHaveFocus()
    single(body())
    expect(layer()).not.toBeNull()
    box.remove()
  })

  it('tap while the emoji panel is open only puts the panel away, even though the messages move under the finger', () => {
    show(message({ senderId: 'u2' }), true, false)
    show(message({ id: 'm2', senderId: 'u2', body: '下一条' }), true, false)
    const [first, second] = document.querySelectorAll('.msg-body')
    const panel = document.createElement('div')
    panel.className = 'sticker-panel composer-emoji-panel'
    document.body.append(panel)
    single(first)
    expect(layer()).toBeNull()
    panel.remove()
    // 按下去以后画面挪了，松手时手指下面是另一条：不能给另一条弹
    fireEvent.pointerDown(first, finger)
    fireEvent.pointerUp(second, finger)
    fireEvent.click(second)
    expect(layer()).toBeNull()
    single(second)
    expect(layer()).not.toBeNull()
  })

  it('double tap opens only a row of emoji, no menu; picking one reacts and closes it', () => {
    show(message({ senderId: 'u2' }), true, false)
    tap(body())
    act(() => void vi.advanceTimersByTime(120))
    tap(body())
    act(() => void vi.advanceTimersByTime(100))
    // 手快点了第三下：刚冒出来的表情不算点中，条也不收
    const thumb = within(bar()!).getByRole('button', { name: '👍' })
    fireEvent.pointerDown(thumb, finger)
    fireEvent.click(thumb, { detail: 1 })
    fireEvent.pointerDown(document.body, finger)
    expect(toggleReaction).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(400))
    expect(layer()).toBeNull()
    expect(within(bar()!).getAllByRole('button')).toHaveLength(7)
    fireEvent.click(thumb, { detail: 1 })
    expect(toggleReaction).toHaveBeenCalledTimes(1)
    expect(bar()).toBeNull()
  })

  it('iPhone: a double tap works when the browser sends one late click or none at all', () => {
    show(message({ senderId: 'u2' }), true, false)
    const touchOnly = () => {
      fireEvent.pointerDown(body(), finger)
      fireEvent.touchStart(body(), touch(100, 100))
      act(() => void vi.advanceTimersByTime(60))
      fireEvent.pointerUp(body(), finger)
      fireEvent.touchEnd(body())
    }
    // 一个 click 都不来
    touchOnly()
    act(() => void vi.advanceTimersByTime(120))
    touchOnly()
    expect(bar()).not.toBeNull()
    act(() => void vi.advanceTimersByTime(1000))
    expect(layer()).toBeNull()
    fireEvent.pointerDown(document.body, finger)
    expect(bar()).toBeNull()
    act(() => void vi.advanceTimersByTime(1000))
    // 只来第一下的 click；双击以后又晚到一个
    tap(body())
    act(() => void vi.advanceTimersByTime(120))
    touchOnly()
    expect(bar()).not.toBeNull()
    fireEvent.click(body())
    act(() => void vi.advanceTimersByTime(1000))
    expect(bar()).not.toBeNull()
    expect(layer()).toBeNull()
  })

  it.each([
    ['picture', '.attachment-image', { attachments: [{ id: 'p1', fileName: 'a.png', mimeType: 'image/png', size: 3, width: 10, height: 10, image: true, thumbnail: true }] }],
    ['video', '.attachment-video-open', { attachments: [{ id: 'v1', fileName: 'a.mp4', mimeType: 'video/mp4', size: 3, width: 10, height: 10, image: false, thumbnail: true }] }],
    ['file', '.attachment-file', { attachments: [{ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', size: 3, image: false, thumbnail: false }] }],
    ['sticker', '.msg-sticker', { sticker: { id: 's1', url: '/s1.png', emoji: '😂', width: 100, height: 100 } }],
  ])('double tap on a %s opens the row of emoji; one tap still opens it, after the wait', (_, selector, extra) => {
    show(message({ senderId: 'u2', body: '', ...extra } as Partial<Message>), true, false)
    const it = document.querySelector<HTMLElement>(`.msg-body ${selector}`)!
    // 真的点到它身上的次数
    const opened = vi.fn((e: Event) => e.preventDefault())
    it.addEventListener('click', opened)
    const real = () => {
      fireEvent.pointerDown(it, finger)
      fireEvent.touchStart(it, touch(100, 100))
      fireEvent.touchEnd(it)
      fireEvent.pointerUp(it, finger)
      return fireEvent.click(it, { detail: 1 })
    }
    // 先接住，浏览器自己不会打开、下载
    expect(real()).toBe(false)
    act(() => void vi.advanceTimersByTime(120))
    real()
    act(() => void vi.advanceTimersByTime(1000))
    expect(bar()).not.toBeNull()
    expect(document.querySelector('.msg-body dialog')).toBeNull()
    act(() => void closeTopmost(null))
    opened.mockClear()
    real()
    act(() => void vi.advanceTimersByTime(DOUBLE_TAP_WAIT_MS))
    expect(opened).toHaveBeenCalledTimes(1)
    expect(bar()).toBeNull()
    expect(layer()).toBeNull()
  })

  it('the play button of an audio file is not held back', () => {
    show(message({ senderId: 'u2', body: '', attachments: [{ id: 'a1', fileName: 'a.mp3', mimeType: 'audio/mpeg', size: 3, image: false, thumbnail: false }] } as unknown as Partial<Message>), true, false)
    const play = document.querySelector<HTMLElement>('.attachment-audio-play')!
    const clicked = vi.fn((e: Event) => e.stopPropagation())
    play.addEventListener('click', clicked)
    fireEvent.pointerDown(play, finger)
    fireEvent.click(play, { detail: 1 })
    expect(clicked).toHaveBeenCalledTimes(1)
  })

  it('double tap: a tap elsewhere or the back key only puts the row away; ＋ opens all emoji', () => {
    show(message({ senderId: 'u2' }), true, false)
    const open = () => {
      tap(body())
      tap(body())
      act(() => void vi.advanceTimersByTime(400))
      expect(bar()).not.toBeNull()
    }
    open()
    single(body())
    expect(bar()).toBeNull()
    expect(layer()).toBeNull()
    open()
    act(() => void closeTopmost(null))
    expect(bar()).toBeNull()
    open()
    fireEvent.click(within(bar()!).getByRole('button', { name: '更多表情' }))
    expect(bar()).toBeNull()
    expect(layer()!.querySelector('.msg-focus-picker')).not.toBeNull()
    expect(within(layer()!).queryAllByRole('menuitem')).toHaveLength(0)
  })

  it('a tap followed by a scroll or two slow taps are not a double tap', () => {
    show(message({ senderId: 'u2' }), true, false)
    tap(body())
    // 紧接着按下去开始滚动：什么都不弹
    act(() => void vi.advanceTimersByTime(100))
    fireEvent.pointerDown(body(), finger)
    act(() => void vi.advanceTimersByTime(1000))
    expect(layer()).toBeNull()
    expect(bar()).toBeNull()
    single(body())
    expect(layer()).not.toBeNull()
    expect(bar()).toBeNull()
  })

  it('tapping, holding or swiping inside a dialog opened from the message leaves the message alone', () => {
    act(() => useReplyDraft.getState().set('c1', undefined))
    show(message({
      senderId: 'u2',
      body: '',
      sticker: { id: 's1', url: '/s1.png', emoji: '😂', width: 100, height: 100 },
    } as Partial<Message>), true, false)
    fireEvent.click(document.querySelector('button.msg-sticker')!)
    const dialog = document.querySelector('.msg-body dialog')!
    const picture = dialog.querySelector('img')!
    tap(picture)
    expect(layer()).toBeNull()
    fireEvent.touchStart(picture, touch(100, 100))
    act(() => void vi.advanceTimersByTime(600))
    fireEvent.touchEnd(picture)
    expect(layer()).toBeNull()
    fireEvent.touchStart(picture, touch(100, 100))
    for (let x = 110; x <= 220; x += 10) fireEvent.touchMove(picture, touch(x, 100))
    fireEvent.touchEnd(picture)
    expect(useReplyDraft.getState().byConversation.c1).toBeUndefined()
  })

  it('tap on a picture or a link does what it always did', () => {
    show(message({
      senderId: 'u2',
      body: '看 https://example.com',
      attachments: [{ id: 'p1', fileName: 'a.png', mimeType: 'image/png', size: 3, width: 10, height: 10, image: true, thumbnail: true }],
    }), true, false)
    document.querySelector('.msg-body a')!.addEventListener('click', (e) => e.preventDefault())
    tap(document.querySelector('.msg-body a')!)
    expect(layer()).toBeNull()
    tap(screen.getByRole('button', { name: '查看大图：a.png' }).querySelector('img')!)
    expect(layer()).toBeNull()
    expect(document.querySelector('dialog.viewer')).not.toBeNull()
  })

  it('narrow window on a computer: the mouse gets the toolbar and the right-click menu, a click opens nothing', () => {
    show(message({ senderId: 'u2' }), true, false)
    rest([document.querySelector('.msg-bubble-wrap')!], mouse)
    expect(screen.getByRole('toolbar', { name: '消息操作' })).toBeInTheDocument()
    fireEvent.pointerDown(body(), mouse)
    fireEvent.click(body())
    expect(layer()).toBeNull()
    fireEvent.pointerDown(body(), { ...mouse, button: 2 })
    expect(fireEvent.contextMenu(body(), { clientX: 30, clientY: 30 })).toBe(false)
    expect(menuNames()).toContain('回复')
  })

  it('narrow window on a computer: right-click on a picture has 复制图片 and 下载', () => {
    show(message({
      senderId: 'u2',
      body: '',
      attachments: [{ id: 'p1', fileName: 'a.png', mimeType: 'image/png', size: 3, width: 10, height: 10, image: true, thumbnail: true }],
    }), true, false)
    const img = screen.getByRole('button', { name: '查看大图：a.png' }).querySelector('img')!
    fireEvent.pointerDown(img, { ...mouse, button: 2 })
    expect(fireEvent.contextMenu(img, { clientX: 30, clientY: 30 })).toBe(false)
    expect(menuNames()).toEqual(expect.arrayContaining(['复制图片', '下载']))
  })

  it('a finger held down still keeps the browser’s own menu away and opens no second one', () => {
    show(message({ senderId: 'u2' }), true, false)
    fireEvent.pointerDown(body(), finger)
    fireEvent.touchStart(body(), touch(100, 100))
    expect(fireEvent.contextMenu(body())).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('long press 400ms opens the bottom sheet with emoji row and text menu', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(399))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(2))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    expect(within(sheet).getAllByRole('button', { name: /^(👍|❤️|😆|😮|😢|😡)$/ })).toHaveLength(6)
    expect(within(sheet).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['回复', '复制', '选择文字', '转发', '多选', '置顶到聊天顶部', '编辑', '删除'])
    expect(within(sheet).queryByText(/^编辑于/)).not.toBeInTheDocument()
  })

  it('sheet: the emoji I already put there is in the row and marked, even when it is not a common one', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '👌', userIds: ['u1'] }] }))
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const row = document.querySelector<HTMLElement>('.msg-focus-emoji')!
    expect(within(row).getAllByRole('button')).toHaveLength(7)
    expect(within(row).getByRole('button', { name: '👌' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('sheet: the top says which message was pressed (the sheet often covers it)', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    expect(sheet.querySelector('.msg-sheet-preview')).toHaveTextContent('你好，世界')
  })

  it('sheet: an edited message shows when it was edited at the top (no hover on a phone), tapping it opens the history', () => {
    vi.setSystemTime(new Date(2026, 11, 8, 21, 0))
    show(message({ editedAt: new Date(2026, 11, 8, 20, 25).toISOString() }))
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    fireEvent.click(within(sheet).getByRole('button', { name: '编辑于 今天 20:25 · 查看编辑记录' }))
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: '编辑记录' })).toBeInTheDocument()
  })

  it('moving more than 10px (scrolling) cancels the long press', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    fireEvent.touchMove(body(), touch(100, 112))
    act(() => void vi.advanceTimersByTime(600))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a small wobble and letting go early do not open it either way', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    fireEvent.touchMove(body(), touch(104, 103))
    act(() => void vi.advanceTimersByTime(300))
    fireEvent.touchEnd(body())
    act(() => void vi.advanceTimersByTime(600))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('sheet: tapping an emoji reacts and closes; a menu item acts and closes', async () => {
    const m = message({ senderId: 'u2' })
    show(m)
    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.click(within(screen.getByRole('dialog', { name: '消息操作' })).getByRole('button', { name: '😢' }))
    expect(toggleReaction).toHaveBeenCalledWith(m, '😢', 'u1')
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()

    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.click(within(screen.getByRole('dialog', { name: '消息操作' })).getByRole('menuitem', { name: '复制' }))
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    expect(copyText).toHaveBeenCalledWith('你好，世界')
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
    expect(screen.getByText('已复制')).toBeInTheDocument()
  })

  describe('select text: copy only a few words', () => {
    const open = (m: Message) => {
      show(m)
      fireEvent.touchStart(body(), touch(1, 1))
      act(() => void vi.advanceTimersByTime(450))
      fireEvent.click(within(screen.getByRole('dialog', { name: '消息操作' })).getByRole('menuitem', { name: '选择文字' }))
      const dialog = screen.getByRole('dialog', { name: '选择文字' })
      return { dialog, text: dialog.querySelector<HTMLElement>('.select-text-body')!, copy: within(dialog).getByRole('button', { name: '复制' }) }
    }
    const select = (from: Node, start: number, to: Node, end: number) => {
      window.getSelection()!.setBaseAndExtent(from, start, to, end)
      fireEvent(document, new Event('selectionchange'))
    }
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    afterEach(() => window.getSelection()?.removeAllRanges())

    it('copies the selected part, then closes and says 已复制; with nothing selected it does nothing', async () => {
      const { text, copy } = open(message())
      expect(copy).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(copy)
      await settle()
      expect(copyText).not.toHaveBeenCalled()

      select(text.firstChild!, 3, text.firstChild!, 5)
      expect(copy).toHaveAttribute('aria-disabled', 'false')
      fireEvent.click(copy)
      await settle()
      expect(copyText).toHaveBeenCalledWith('世界')
      expect(screen.queryByRole('dialog', { name: '选择文字' })).not.toBeInTheDocument()
      expect(screen.getByText('已复制')).toBeInTheDocument()
    })

    it('still copies when pressing the button drops the selection first', async () => {
      const { text, copy } = open(message())
      select(text.firstChild!, 0, text.firstChild!, 2)
      fireEvent.pointerDown(copy)
      window.getSelection()!.removeAllRanges()
      fireEvent(document, new Event('selectionchange'))
      fireEvent.click(copy)
      await settle()
      expect(copyText).toHaveBeenCalledWith('你好')
    })

    it('keeps emoji, and leaves out what is outside the message text', async () => {
      const { dialog, text, copy } = open(message({ body: '好的👍明天见' }))
      select(text.firstChild!, 1, dialog, dialog.childNodes.length)
      fireEvent.click(copy)
      await settle()
      expect(copyText).toHaveBeenCalledWith('的👍明天见')
    })

    it('lets the system long-press menu through (the chat itself blocks it)', () => {
      const { text } = open(message())
      expect(fireEvent.contextMenu(text)).toBe(true)
    })

    it('a picture without words has no such item', () => {
      show(message({ body: '', attachments: [{ id: 'a1', fileName: 'a.png', mimeType: 'image/png', size: 1, image: true }] as Message['attachments'] }))
      fireEvent.touchStart(body(), touch(1, 1))
      act(() => void vi.advanceTimersByTime(450))
      expect(menuNames()).not.toContain('选择文字')
    })
  })

  it('sheet: Esc closes it and focus goes back to where it was', () => {
    show(message())
    body().tabIndex = -1
    body().focus()
    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    fireEvent.keyDown(sheet, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
    expect(body()).toHaveFocus()
  })

  it('sheet: edit moves to the composer and delete asks first', () => {
    const m = message()
    show(m)
    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.click(within(screen.getByRole('dialog', { name: '消息操作' })).getByRole('menuitem', { name: '编辑' }))
    expect(useEditDraft.getState().byConversation.c1).toEqual(m)
    act(() => useEditDraft.getState().set('c1', undefined))

    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.click(within(screen.getByRole('dialog', { name: '消息操作' })).getByRole('menuitem', { name: '删除' }))
    expect(recall).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: '删除这条消息？' })).toBeInTheDocument()
  })

  it('sheet: the full emoji group marks reactions I already added', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '🎉', userIds: ['u1'] }] }))
    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    fireEvent.click(within(sheet).getByRole('button', { name: '加表情' }))
    const group = within(sheet).getByRole('group', { name: '加表情' })
    expect(within(group).getAllByRole('button', { name: '🎉' })[0]).toHaveAttribute('aria-pressed', 'true')
    expect(within(group).getAllByRole('button', { name: '🙏' })[0]).toHaveAttribute('aria-pressed', 'false')
  })

  it('long press on a reaction tag opens the Reactions panel: everyone with their emojis, tabs per emoji', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '👍', userIds: ['u2', 'u3'] }, { emoji: '❤️', userIds: ['u2'] }] }))
    const tag = screen.getByRole('button', { name: /回应了 ❤️/ })
    fireEvent.touchStart(tag, touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.touchEnd(tag)
    fireEvent.click(tag)
    // 长按之后松手的那一下点击不能算成点了标签
    expect(toggleReaction).not.toHaveBeenCalled()
    const box = screen.getByRole('dialog', { name: '回应', hidden: true })
    expect(box).toHaveClass('sheet-bottom')
    // 全部：每人一行，带头像，右边是他点的所有表情
    const rows = () => [...box.querySelectorAll('.reactions-sheet-list li')]
    expect(rows()).toHaveLength(2)
    expect(rows()[0]).toHaveTextContent('王芳')
    expect(rows()[0].querySelector('.avatar')).not.toBeNull()
    expect(rows()[0].querySelectorAll('.reactions-sheet-emojis > *')).toHaveLength(2)
    expect(rows()[1]).toHaveTextContent('同事3')
    expect(within(box).getByRole('button', { name: '全部', hidden: true })).toHaveAttribute('aria-pressed', 'true')
    // 切到 ❤️：只剩点了 ❤️ 的人
    fireEvent.click(within(box).getByRole('button', { name: '❤️ 1', hidden: true }))
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('王芳')
    fireEvent.click(within(box).getByRole('button', { name: '关闭', hidden: true }))
    expect(box.querySelector('.reactions-sheet-list')).toBeNull()
  })

  it('long press lifts a copy of the bubble with the emoji bar above it and an icon menu below', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const layer = screen.getByRole('dialog', { name: '消息操作' })
    const copy = layer.querySelector('.msg-focus-bubble')!
    // 一份一样的气泡（不能点、读屏不念），外层带着这一行的类，颜色和圆角一样
    expect(copy).toHaveAttribute('aria-hidden', 'true')
    expect(copy).toHaveClass('msg', 'is-mine')
    expect(copy.querySelector('.msg-body')).toHaveTextContent('你好，世界')
    expect(copy.querySelector('[id]')).toBeNull()
    // 菜单每项右边一个图标
    expect(within(layer).getAllByRole('menuitem').every((b) => b.querySelector('svg'))).toBe(true)
  })

  it('long press near the bottom of the screen moves the whole menu up so it fits', () => {
    // jsdom 不排版：没打开的弹窗高 0（和浏览器一样），打开了整块 400 高；按住的那条在屏幕靠下（离底 60px）
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('msg-focus-stack') && this.closest('dialog[open]') ? 400 : 0
    })
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      top: window.innerHeight - 60, bottom: window.innerHeight - 20, left: 10, right: 200, width: 190, height: 40, x: 10, y: 0,
      toJSON: () => ({}),
    })
    try {
      show(message())
      fireEvent.touchStart(body(), touch(100, 100))
      act(() => void vi.advanceTimersByTime(401))
      const stack = document.querySelector<HTMLElement>('.msg-focus-stack')!
      expect(parseFloat(stack.style.top) + 400).toBeLessThanOrEqual(window.innerHeight - 12)
    } finally {
      height.mockRestore()
      rect.mockRestore()
    }
  })

  it('the click that follows lifting the finger does not hit whatever is now under it', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const layer = screen.getByRole('dialog', { name: '消息操作' })
    // 松手跟来的点击（带指针，detail 1）落在菜单项上：不算
    fireEvent.click(within(layer).getByRole('menuitem', { name: '编辑' }), { detail: 1 })
    expect(useEditDraft.getState().byConversation.c1).toBeUndefined()
    expect(screen.getByRole('dialog', { name: '消息操作' })).toBeInTheDocument()
    // 手指重新按下以后才算
    fireEvent.pointerDown(within(layer).getByRole('menuitem', { name: '编辑' }))
    fireEvent.click(within(layer).getByRole('menuitem', { name: '编辑' }), { detail: 1 })
    expect(useEditDraft.getState().byConversation.c1).toBeDefined()
    act(() => useEditDraft.getState().set('c1', undefined))
  })

  it('tapping the blank space first folds the emoji panel back to the menu, then closes the layer', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const layer = screen.getByRole('dialog', { name: '消息操作' })
    fireEvent.pointerDown(within(layer).getByRole('button', { name: '加表情' }))
    fireEvent.click(within(layer).getByRole('button', { name: '加表情' }), { detail: 1 })
    expect(within(layer).getByRole('group', { name: '加表情' })).toBeInTheDocument()
    // 整块铺满屏幕宽度：面板旁边的空白点下去落在这一块上，也算点暗处。
    // 第一次只收起全部表情（松手后跟来的 click 不再算一次），回到菜单
    const stack = layer.querySelector<HTMLElement>('.msg-focus-stack')!
    fireEvent.pointerDown(stack)
    fireEvent.pointerUp(stack)
    fireEvent.click(stack, { detail: 1 })
    expect(screen.getByRole('dialog', { name: '消息操作' })).toBeInTheDocument()
    expect(within(layer).queryByRole('group', { name: '加表情' })).not.toBeInTheDocument()
    expect(within(layer).getByRole('menuitem', { name: '编辑' })).toBeInTheDocument()
    // 再点一次空白才整层关掉
    fireEvent.pointerDown(stack)
    fireEvent.pointerUp(stack)
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
  })

  it('closing with a finger tap on the blank space does not let that tap hit what is underneath', () => {
    show(message())
    const behind = vi.fn()
    const under = document.createElement('button')
    under.addEventListener('click', behind)
    document.body.append(under)
    try {
      fireEvent.touchStart(body(), touch(100, 100))
      act(() => void vi.advanceTimersByTime(401))
      const layer = screen.getByRole('dialog', { name: '消息操作' })
      fireEvent.pointerDown(layer, { pointerType: 'touch' })
      fireEvent.pointerUp(layer, { pointerType: 'touch' })
      expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
      // 松手后浏览器补的 click 落在下面的按钮上：吞掉
      fireEvent.click(under, { detail: 1 })
      expect(behind).not.toHaveBeenCalled()
      // 之后再点就照常
      fireEvent.click(under, { detail: 1 })
      expect(behind).toHaveBeenCalledTimes(1)
    } finally {
      under.remove()
    }
  })

  it('swiping right past 60px replies; the bubble follows the finger and springs back', () => {
    const m = message({ senderId: 'u2' })
    show(m)
    act(() => useReplyDraft.getState().set('c1', undefined))
    const row = document.querySelector<HTMLElement>('.msg')!
    fireEvent.touchStart(body(), touch(100, 100))
    fireEvent.touchMove(body(), touch(130, 102))
    expect(row).toHaveClass('is-swiping')
    expect(row).not.toHaveClass('is-swipe-armed')
    expect(row.style.getPropertyValue('--swipe-x')).toBe('30px')
    fireEvent.touchMove(body(), touch(170, 104))
    expect(row).toHaveClass('is-swipe-armed')
    // 过了 400ms 也不算长按
    act(() => void vi.advanceTimersByTime(500))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.touchEnd(body())
    expect(useReplyDraft.getState().byConversation.c1).toEqual(m)
    expect(row).not.toHaveClass('is-swiping')
    expect(row.style.getPropertyValue('--swipe-x')).toBe('0px')
  })

  it('a short swipe, a swipe to the left or a mostly vertical move does not reply', () => {
    show(message({ senderId: 'u2' }))
    act(() => useReplyDraft.getState().set('c1', undefined))
    for (const to of [touch(140, 100), touch(30, 100), touch(120, 160)]) {
      fireEvent.touchStart(body(), touch(100, 100))
      fireEvent.touchMove(body(), to)
      fireEvent.touchEnd(body())
    }
    expect(useReplyDraft.getState().byConversation.c1).toBeUndefined()
  })

  it('cannot swipe to reply where replying is not allowed (announcement channels)', () => {
    show(message({ senderId: 'u2' }), false)
    fireEvent.touchStart(body(), touch(100, 100))
    fireEvent.touchMove(body(), touch(180, 100))
    expect(document.querySelector('.msg')).not.toHaveClass('is-swiping')
    fireEvent.touchEnd(body())
    expect(useReplyDraft.getState().byConversation.c1).toBeUndefined()
  })

})
