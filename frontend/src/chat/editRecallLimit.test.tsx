import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import type { Message } from '../api/types'
import i18n from '../i18n'
import { noteServerDate, passed, resetServerClock } from '../lib/serverClock'
import { stubViewport } from '../test/media'
import { MessageItem } from './MessageItem'
import type { MemberMap } from './names'
import { hoverMessages } from '../test/messageTools'

vi.mock('./sync', () => ({ toggleReaction: vi.fn(async () => {}), edit: vi.fn(async () => {}), recall: vi.fn(async () => {}) }))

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
const members: MemberMap = new Map([['u1', { displayName: 'Ana', avatarUrl: null }]])

const NOW = new Date('2026-12-08T12:00:00Z')
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3600_000).toISOString()

const message = (patch: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    seq: 1,
    updatedSeq: 1,
    senderId: 'u1',
    clientMsgId: 'x1',
    body: '你好',
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: [],
    editedAt: null,
    deletedAt: null,
    createdAt: hoursFromNow(-1),
    systemEvent: null,
    ...patch,
  }) as Message

function show(m: Message) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  return render(
    <QueryClientProvider client={client}>
      <MessageItem message={m} grouped={false} members={members} active={false} onActivate={() => {}} />
    </QueryClientProvider>,
  )
}

const menuNames = () => screen.getAllByRole('menuitem').map((b) => b.textContent)
const openMenu = () => {
  hoverMessages()
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
}

describe('edit and recall time limit', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    resetServerClock()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('within the limit: edit is in the menu', () => {
    show(message({ editableUntil: hoursFromNow(23), recallableUntil: hoursFromNow(23) }))
    openMenu()
    expect(menuNames()).toContain('编辑')
  })

  it('past the limit: no edit', () => {
    show(message({ editableUntil: hoursFromNow(-1), recallableUntil: hoursFromNow(-1) }))
    openMenu()
    expect(menuNames()).not.toContain('编辑')
  })

  it('no deadline (unlimited, or old data without the field): edit stays', () => {
    show(message({ editableUntil: null }))
    openMenu()
    expect(menuNames()).toContain('编辑')
  })

  it('goes by the server clock, not this computer’s clock', () => {
    // 本机慢了 2 小时：服务器已经过了截止时间
    noteServerDate(new Date(NOW.getTime() + 2 * 3600_000).toUTCString())
    expect(passed(hoursFromNow(1))).toBe(true)
    expect(passed(hoursFromNow(3))).toBe(false)
    expect(passed(null)).toBe(false)
    expect(passed(undefined)).toBe(false)
    show(message({ editableUntil: hoursFromNow(1), recallableUntil: hoursFromNow(1) }))
    openMenu()
    expect(menuNames()).not.toContain('编辑')
  })
})
