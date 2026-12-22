import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { MessageItem } from './MessageItem'
import { useMessageSelection } from './messageSelection'
import type { MemberMap } from './names'
import { useReplyDraft } from './replyDraft'
import { SelectionBar } from './SelectionBar'
import { useMessageStore } from './messageStore'
import { forwardMessage } from '../api/conversations'
import { hideForMe, recall } from './sync'

vi.mock('./sync', () => ({ toggleReaction: vi.fn(async () => {}), hideForMe: vi.fn(async () => {}), recall: vi.fn(async () => {}) }))
vi.mock('./sendTargets', () => ({
  useSendTargets: () => ({
    me: { id: 'u1' },
    chatPeople: new Map(),
    loading: false,
    targets: [{ conversation: { id: 'c9', type: 'channel', name: '公告' }, title: '公告', place: '总部' }],
  }),
}))
vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  forwardMessage: vi.fn(async () => ({ messages: [] })),
}))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])

const message = (id: string, seq: number, body: string): Message =>
  ({
    id, conversationId: 'c1', seq, updatedSeq: seq, senderId: 'u2', clientMsgId: id, body, replyToId: null, replyTo: null,
    mentionIds: [], mentionsAll: false, reactions: [], attachments: [], editedAt: null, deletedAt: null,
    createdAt: '2026-12-07T09:45:00Z', systemEvent: null,
  }) as Message

const m1 = message('m1', 1, '第一条')
const m2 = message('m2', 2, '第二条')

function show(inline = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  useMessageStore.setState((s) => ({
    byConversation: { ...s.byConversation, c1: { ...s.byConversation.c1, messages: [m1, m2] } },
  }))
  return render(
    <QueryClientProvider client={client}>
      <MessageItem message={m1} grouped={false} members={members} active={false} onActivate={() => {}} />
      <MessageItem message={m2} grouped={false} members={members} active={false} onActivate={() => {}} />
      <SelectionBar conversationId="c1" inline={inline} />
    </QueryClientProvider>,
  )
}

const rows = () => [...document.querySelectorAll<HTMLElement>('.msg')]
const touch = { touches: [{ clientX: 300, clientY: 100 }] }

describe('phone: select several messages and forward them', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
    vi.clearAllMocks()
    vi.useFakeTimers()
    useMessageSelection.getState().clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** 长按第一行气泡旁边的空白处，松手（后面跟着系统补的 click） */
  const pressBlank = () => {
    fireEvent.touchStart(rows()[0], touch)
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.touchEnd(rows()[0])
    fireEvent.click(rows()[0])
  }

  it('long press on the blank part of a row starts selecting that message; the click after letting go does not undo it', () => {
    show()
    pressBlank()
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
    expect(rows()[0]).toHaveClass('is-selected')
    expect(screen.getByRole('toolbar', { name: '选中的消息' })).toHaveTextContent('已选 1 条')
  })

  it('every action keeps its words in a label the narrow layout can hide, and still has a name', () => {
    show()
    pressBlank()
    for (const name of ['删除', '下载', '转发']) {
      const button = screen.getByRole('button', { name })
      expect(button.querySelector('.msg-select-label')).toHaveTextContent(name)
      expect(button).toHaveAttribute('aria-label', name)
    }
  })

  it('while selecting, tapping a row toggles it (also on the bubble), and unselecting the last one leaves selection', () => {
    show()
    pressBlank()
    fireEvent.pointerDown(rows()[1])
    fireEvent.click(rows()[1].querySelector('.msg-body')!)
    expect(rows()[1]).toHaveClass('is-selected')
    expect(screen.getByRole('toolbar')).toHaveTextContent('已选 2 条')
    fireEvent.pointerDown(rows()[0])
    fireEvent.click(rows()[0])
    fireEvent.pointerDown(rows()[1])
    fireEvent.click(rows()[1])
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
    expect(rows()[0]).not.toHaveClass('is-selectable')
  })

  it('while selecting, a long press on a bubble does not open the menu or swipe to reply', () => {
    show()
    pressBlank()
    fireEvent.touchStart(rows()[1].querySelector('.msg-body')!, touch)
    act(() => void vi.advanceTimersByTime(450))
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
    expect(useReplyDraft.getState().byConversation?.c1 ?? null).toBeNull()
  })

  it('the bubble menu has 「多选」 too', () => {
    show()
    fireEvent.touchStart(rows()[1].querySelector('.msg-body')!, touch)
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.pointerDown(screen.getByRole('dialog', { name: '消息操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '多选' }))
    expect(rows()[1]).toHaveClass('is-selected')
    expect(rows()[0]).not.toHaveClass('is-selected')
  })

  it('forward sends the picked messages one by one in the order they were written, then leaves selection', async () => {
    show()
    // 先选第二条，再选第一条：转发时还是按消息的先后
    fireEvent.touchStart(rows()[1], touch)
    act(() => void vi.advanceTimersByTime(450))
    fireEvent.touchEnd(rows()[1])
    fireEvent.pointerDown(rows()[0])
    fireEvent.click(rows()[0])
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: '转发' }))
    fireEvent.click(screen.getByRole('button', { name: /公告/ }))
    vi.useRealTimers()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '转发（1）' }))
    })
    expect(vi.mocked(forwardMessage).mock.calls.map(([id, to]) => [id, to])).toEqual([['m1', ['c9']], ['m2', ['c9']]])
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
    expect(screen.getByText('已转发到 1 个会话')).toBeInTheDocument()
  })

  it('delete asks first, then deletes the picked messages for me in one go and leaves selection', async () => {
    show()
    pressBlank()
    fireEvent.pointerDown(rows()[1])
    fireEvent.click(rows()[1])
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog', { name: '删除 2 条消息？' })
    // 都是别人的消息：只能只对我删除
    expect(within(dialog).queryByRole('button', { name: '为所有人撤回' })).not.toBeInTheDocument()
    vi.useRealTimers()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))
    })
    expect(vi.mocked(hideForMe)).toHaveBeenCalledWith([m1, m2])
    expect(recall).not.toHaveBeenCalled()
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('✕ leaves selection', () => {
    show()
    pressBlank()
    fireEvent.click(screen.getByRole('button', { name: '取消多选' }))
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })
})

describe('phone: the long-press menu', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
    vi.useFakeTimers()
    useMessageSelection.getState().clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('touching the dark area closes it as soon as the finger lifts, even without a click', () => {
    show()
    fireEvent.touchStart(rows()[0].querySelector('.msg-body')!, touch)
    act(() => void vi.advanceTimersByTime(450))
    const sheet = screen.getByRole('dialog', { name: '消息操作' })
    fireEvent.pointerDown(sheet)
    fireEvent.pointerUp(sheet)
    expect(screen.queryByRole('dialog', { name: '消息操作' })).not.toBeInTheDocument()
  })
})

describe('computer: right-click a message (bubble or the blank beside it) for the menu, 「多选」 from there', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    useMessageSelection.getState().clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    window.getSelection()?.removeAllRanges()
  })

  it('right-click on the blank part of a row opens the message menu at the mouse, with 「多选」', () => {
    show(true)
    const opened = fireEvent.contextMenu(rows()[1], { clientX: 500, clientY: 200 })
    expect(opened).toBe(false)
    const menu = screen.getByRole('menu', { name: '消息操作' })
    expect(within(menu).getByRole('menuitem', { name: '多选' })).toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '多选' }))
    expect(rows()[1]).toHaveClass('is-selected')
    expect(screen.getByRole('toolbar', { name: '选中的消息' })).toHaveTextContent('已选 1 条')
  })

  it('right-click on the bubble opens the same menu', () => {
    show(true)
    fireEvent.contextMenu(rows()[0].querySelector('.msg-body')!, { clientX: 100, clientY: 100 })
    expect(screen.getByRole('menu', { name: '消息操作' })).toBeInTheDocument()
  })

  it('while selecting, clicking rows toggles them, and Esc leaves selection', () => {
    show(true)
    fireEvent.contextMenu(rows()[0])
    fireEvent.click(screen.getByRole('menuitem', { name: '多选' }))
    fireEvent.pointerDown(rows()[1])
    fireEvent.click(rows()[1].querySelector('.msg-body')!)
    expect(screen.getByRole('toolbar', { name: '选中的消息' })).toHaveTextContent('已选 2 条')
    // 多选时右键不再弹菜单
    fireEvent.contextMenu(rows()[1])
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('toolbar', { name: '选中的消息' })).not.toBeInTheDocument()
    expect(rows()[0]).not.toHaveClass('is-selectable')
  })

  it('with text selected, right-click is left to the browser (copy)', () => {
    show(true)
    const text = rows()[0].querySelector('.msg-body')!
    const range = document.createRange()
    range.selectNodeContents(text)
    window.getSelection()!.addRange(range)
    expect(fireEvent.contextMenu(text)).toBe(true)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
