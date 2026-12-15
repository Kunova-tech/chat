import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Conversation } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { Composer } from './Composer'
import type { MemberMap } from './names'
import { useRecentEmoji } from './recentEmoji'
import { textDrafts } from './textDrafts'

// 手机输入框的表情面板（像 WhatsApp）：上面分类，搜索框点了放大镜才出来，右下角退格

vi.mock('./sync', () => ({
  send: vi.fn(),
  edit: vi.fn(async () => {}),
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members: MemberMap = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])
const conversation = { id: 'cp1', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], postPolicy: 'everyone' } as unknown as Conversation

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <Composer conversation={conversation} members={members} placeholder="发消息给 王芳" autoFocus={false} />
    </QueryClientProvider>,
  )
}

const input = () => screen.getByRole('combobox', { name: '发消息给 王芳' }) as HTMLTextAreaElement
const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: '表情和贴纸' }))
  return screen.getByRole('dialog', { name: '插入表情' })
}
const typed = (value: string) => fireEvent.change(input(), { target: { value, selectionStart: value.length } })

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  stubViewport(true)
  textDrafts.clear()
  useRecentEmoji.setState({ list: ['🎉', '👍'] })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('emoji panel on a phone', () => {
  it('tapping send keeps the panel open and the keyboard down, so more emoji can follow (like WeChat, Telegram)', async () => {
    const { send } = await import('./sync')
    setup()
    const panel = openPanel()
    fireEvent.click(within(panel).getByRole('button', { name: '🎉' }))
    const sendButton = screen.getByRole('button', { name: '发送' })
    // 真的点：先按下（面板会看按下的地方是不是在它外面），再点
    fireEvent.pointerDown(sendButton)
    fireEvent.mouseDown(sendButton)
    fireEvent.click(sendButton)
    expect(send).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog', { name: '插入表情' })).toBe(panel)
    expect(document.activeElement).not.toBe(input())
    // 接着点表情，进的是空了的输入框
    fireEvent.click(within(panel).getByRole('button', { name: '👍' }))
    expect(input().value).toBe('👍')
  })

  it('categories are on top, the search box only comes with the magnifier at the bottom', () => {
    setup()
    const panel = openPanel()
    const tabs = within(panel).getByRole('toolbar', { name: '表情分类' })
    // 分类在表情上面
    expect(tabs.compareDocumentPosition(within(panel).getByRole('button', { name: '🎉' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(panel).queryByRole('searchbox')).toBeNull()

    const magnifier = within(panel).getByRole('button', { name: '找个表情' })
    fireEvent.click(magnifier)
    expect(magnifier).toHaveAttribute('aria-pressed', 'true')
    expect(within(panel).getByRole('searchbox', { name: '找个表情' })).toBeInTheDocument()
    expect(within(panel).queryByRole('toolbar', { name: '表情分类' })).toBeNull()

    // 再点放大镜收起，回到分类
    fireEvent.click(magnifier)
    expect(within(panel).queryByRole('searchbox')).toBeNull()
    expect(within(panel).getByRole('toolbar', { name: '表情分类' })).toBeInTheDocument()
  })

  it('backspace deletes the character or the whole emoji before the cursor', () => {
    setup()
    typed('好👍🏽🎉')
    const panel = openPanel()
    const backspace = within(panel).getByRole('button', { name: '退格' })

    fireEvent.pointerDown(backspace, { button: 0 })
    fireEvent.pointerUp(backspace)
    expect(input().value).toBe('好👍🏽')
    // 带肤色的表情是几段拼起来的，退格一次整个删掉
    fireEvent.pointerDown(backspace, { button: 0 })
    fireEvent.pointerUp(backspace)
    expect(input().value).toBe('好')
    fireEvent.pointerDown(backspace, { button: 0 })
    fireEvent.pointerUp(backspace)
    expect(input().value).toBe('')
    // 空了再按也不出错
    fireEvent.pointerDown(backspace, { button: 0 })
    fireEvent.pointerUp(backspace)
    expect(input().value).toBe('')
    // 面板还开着
    expect(screen.getByRole('dialog', { name: '插入表情' })).toBeInTheDocument()
  })

  it('holding backspace keeps deleting until let go', () => {
    vi.useFakeTimers()
    setup()
    typed('一二三四五六七八')
    const backspace = within(openPanel()).getByRole('button', { name: '退格' })

    fireEvent.pointerDown(backspace, { button: 0 })
    expect(input().value).toBe('一二三四五六七')
    act(() => vi.advanceTimersByTime(400))
    // 每 70 毫秒删一个（一格一格走，每次都画出来）
    for (let i = 0; i < 3; i++) act(() => vi.advanceTimersByTime(70))
    expect(input().value).toBe('一二三四')
    fireEvent.pointerUp(backspace)
    act(() => vi.advanceTimersByTime(1000))
    expect(input().value).toBe('一二三四')
  })

  it('backspace from the keyboard (Enter on the button) deletes one', () => {
    setup()
    typed('ab')
    const backspace = within(openPanel()).getByRole('button', { name: '退格' })
    fireEvent.click(backspace, { detail: 0 })
    expect(input().value).toBe('a')
  })
})
