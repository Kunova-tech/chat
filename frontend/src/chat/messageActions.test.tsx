import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { ApiError } from '../api/client'
import type { Message } from '../api/types'
import i18n from '../i18n'
import { copyText } from '../lib/clipboard'
import { stubViewport } from '../test/media'
import { MessageItem } from './MessageItem'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { hideForMe, recall, toggleReaction } from './sync'

vi.mock('../lib/clipboard', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('./sync', () => ({
  toggleReaction: vi.fn(async () => {}),
  edit: vi.fn(async () => {}),
  recall: vi.fn(async () => {}),
  hideForMe: vi.fn(async () => {}),
}))

// jsdom 没有 showModal：补一个，行为和浏览器一样（加 open、关的时候发 close 事件、焦点回到打开前的元素）
const opener = new WeakMap<HTMLDialogElement, Element | null>()
beforeEach(() => {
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

function show(m: Message, canReply = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <MessageItem message={m} grouped={false} members={members} active={false} onActivate={() => {}} canReply={canReply} />
    </QueryClientProvider>,
  )
}

const menuNames = () => screen.getAllByRole('menuitem').map((b) => b.textContent)
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: '更多' }))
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
    expect(names).toEqual(['👍', '❤️', '😆', '😮', '😢', '😡', '加表情', '更多'])
  })

  it('quick emoji: one click toggles my reaction', () => {
    const m = message({ senderId: 'u2' })
    show(m)
    fireEvent.click(screen.getByRole('button', { name: '👍' }))
    expect(toggleReaction).toHaveBeenCalledWith(m, '👍', 'u1')
  })

  it('plus: opens the full emoji panel and picking one reacts', () => {
    const m = message({ senderId: 'u2' })
    show(m)
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    fireEvent.click(screen.getByRole('button', { name: '🎉' }))
    expect(toggleReaction).toHaveBeenCalledWith(m, '🎉', 'u1')
  })

  it('menu items: my own text message has reply, copy, edit and delete in that order', () => {
    show(message())
    openMenu()
    expect(menuNames()).toEqual(['回复', '复制', '转发', '置顶到聊天顶部', '编辑', '删除'])
  })

  it('menu items: someone else’s message has no edit, but can still be deleted (for me)', () => {
    show(message({ senderId: 'u2' }))
    openMenu()
    expect(menuNames()).toEqual(['回复', '复制', '转发', '置顶到聊天顶部', '标为未读', '删除'])
  })

  it('menu items: attachment only has no copy and no edit', () => {
    show(
      message({
        body: '',
        attachments: [{ id: 'a1', fileName: 'x.pdf', contentType: 'application/pdf', size: 3, thumbnail: false }] as never,
      }),
    )
    openMenu()
    expect(menuNames()).toEqual(['回复', '转发', '置顶到聊天顶部', '删除'])
  })

  it('menu items: no reply when replying is not possible', () => {
    show(message({ senderId: 'u2' }), false)
    openMenu()
    expect(menuNames()).toEqual(['复制', '转发', '标为未读', '删除'])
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
    await waitFor(() => expect(hideForMe).toHaveBeenCalledWith(m))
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
    await waitFor(() => expect(hideForMe).toHaveBeenCalledWith(m))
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
    await waitFor(() => expect(hideForMe).toHaveBeenCalledWith(m))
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
    fireEvent.click(screen.getByRole('button', { name: '🎉' }))
    expect(screen.getByRole('button', { name: '加表情' })).toHaveFocus()
  })

  it('edited: a small 已编辑 right after the text, hover says when', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 8, 21, 0))
    try {
      show(message({ editedAt: new Date(2026, 11, 7, 20, 25).toISOString() }))
      const label = screen.getByText('已编辑')
      expect(label.tagName).toBe('TIME')
      expect(label).toHaveClass('msg-edited')
      expect(label).toHaveAttribute('title', '编辑于 昨天 20:25')
    } finally {
      vi.useRealTimers()
    }
  })

  it('edit: the whole edit box (with save and cancel) is scrolled into view, not just the text box', () => {
    const scrolled: Element[] = []
    const scroll = vi.fn(function (this: Element) {
      scrolled.push(this)
    })
    window.HTMLElement.prototype.scrollIntoView = scroll
    try {
      show(message())
      openMenu()
      fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }))
      const box = screen.getByRole('textbox', { name: '编辑' })
      expect(box).toHaveFocus()
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
      expect(scrolled).toContain(box.closest('.msg-edit'))
    } finally {
      delete (window.HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    }
  })

  it('keyboard: Esc closes the full emoji panel too', () => {
    show(message())
    fireEvent.click(screen.getByRole('button', { name: '加表情' }))
    expect(screen.getByRole('group', { name: '加表情' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('button', { name: '🎉' }), { key: 'Escape' })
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

  it('tag: shows emoji and count, mine is highlighted, hover text lists who reacted', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '👍', userIds: ['u1', 'u2'] }] }))
    const tag = screen.getByRole('button', { name: /回应了 👍/ })
    expect(tag).toHaveAttribute('aria-pressed', 'true')
    expect(tag).toHaveAttribute('title', '你、王芳 回应了 👍')
    expect(tag).toHaveTextContent('2')
  })

  it('tag: more than ten people end with 等 N 人', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `u${i + 3}`)
    show(message({ reactions: [{ emoji: '❤️', userIds: ids }] }))
    const title = screen.getByRole('button', { name: /回应了 ❤️/ }).getAttribute('title')!
    expect(title).toContain('同事3、')
    expect(title).toContain('同事12')
    expect(title).not.toContain('同事13')
    expect(title).toContain('等 12 人')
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

  it('no hover toolbar on a phone', () => {
    show(message({ senderId: 'u2' }))
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('long press 400ms opens the bottom sheet with emoji row and text menu', () => {
    show(message())
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(399))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(2))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    expect(within(sheet).getAllByRole('button', { name: /^(👍|❤️|😆|😮|😢|😡)$/ })).toHaveLength(6)
    expect(within(sheet).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['回复', '复制', '转发', '置顶到聊天顶部', '编辑', '删除'])
    expect(within(sheet).queryByText(/^编辑于/)).not.toBeInTheDocument()
  })

  it('sheet: an edited message shows when it was edited at the top (no hover on a phone)', () => {
    vi.setSystemTime(new Date(2026, 11, 8, 21, 0))
    show(message({ editedAt: new Date(2026, 11, 8, 20, 25).toISOString() }))
    fireEvent.touchStart(body(), touch(100, 100))
    act(() => void vi.advanceTimersByTime(401))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    expect(within(sheet).getByText('编辑于 今天 20:25')).toBeInTheDocument()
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

  it('sheet: edit opens the edit box and delete asks first', () => {
    show(message())
    fireEvent.touchStart(body(), touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.click(within(screen.getByRole('dialog', { name: '消息操作' })).getByRole('menuitem', { name: '编辑' }))
    expect(screen.getByRole('textbox', { name: '编辑' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('textbox', { name: '编辑' }), { key: 'Escape' })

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
    expect(within(group).getByRole('button', { name: '🎉' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(group).getByRole('button', { name: '🙏' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('long press on a reaction tag lists who reacted', () => {
    show(message({ senderId: 'u2', reactions: [{ emoji: '👍', userIds: ['u2', 'u3'] }] }))
    const tag = screen.getByRole('button', { name: /回应了 👍/ })
    fireEvent.touchStart(tag, touch(1, 1))
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.touchEnd(tag)
    fireEvent.click(tag)
    // 长按之后松手的那一下点击不能算成点了标签
    expect(toggleReaction).not.toHaveBeenCalled()
    const box = screen.getByRole('dialog', { name: /谁回应了/ })
    expect(box).toHaveTextContent('王芳')
    expect(box).toHaveTextContent('同事3')
  })
})
