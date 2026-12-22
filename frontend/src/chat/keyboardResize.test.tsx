import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { chatsKey } from '../api/conversations'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { MessageList } from './MessageList'
import { useMessageStore } from './messageStore'

// 手机上点输入框弹出键盘，消息列表变矮：要按下边对齐（在底部就留在底部），不能 scrollTop 不动、眼前换成上面的旧消息

vi.mock('../api/conversations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/conversations')>()),
  markRead: vi.fn(async () => {}),
}))
vi.mock('./sync', () => ({
  loadLatest: vi.fn(async () => {}),
  catchUp: vi.fn(async () => {}),
  openConversation: vi.fn(async () => {}),
  loadOlder: vi.fn(async () => {}),
  trimOlder: vi.fn(),
  retry: vi.fn(),
  toggleReaction: vi.fn(),
  edit: vi.fn(),
  recall: vi.fn(),
}))

const me = { id: 'u1', email: 'a@k.example', displayName: 'Ana', role: 'employee', locale: 'zh-CN', theme: 'system' }
const members = new Map([
  ['u1', { displayName: 'Ana', avatarUrl: null }],
  ['u2', { displayName: '王芳', avatarUrl: null }],
])

const message = (seq: number): Message =>
  ({
    id: `m${seq}`,
    conversationId: 'c1',
    seq,
    updatedSeq: seq,
    senderId: 'u2',
    clientMsgId: `x${seq}`,
    body: `第 ${seq} 条`,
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
  }) as Message

const conversation = (): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: true,
  isDefault: false,
  lastSeq: 3,
  lastReadSeq: 3,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
})

// jsdom 不排版：消息列表的高度、内容高度、滚动位置由这里假装，滚动位置像浏览器一样夹在 0 和最底之间
const CONTENT = 2000
let height = 800
let top = 0
const originals = ['clientHeight', 'scrollHeight', 'scrollTop'].map(
  (name) => [name, Object.getOwnPropertyDescriptor(Element.prototype, name)] as const,
)
let resized: (() => void)[] = []

function fakeLayout() {
  const isList = (el: Element) => el.classList.contains('msg-scroll')
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) {
      return isList(this) ? height : 0
    },
  })
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      return isList(this) ? CONTENT : 0
    },
  })
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return isList(this) ? top : 0
    },
    set(this: Element, value: number) {
      if (isList(this)) top = Math.max(0, Math.min(value, CONTENT - height))
    },
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      observe() {}
      disconnect() {}
    },
  )
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  client.setQueryData(chatsKey, [conversation()])
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={conversation()} title="王芳" members={members} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** 键盘弹出（或收起）：列表变成这么高，浏览器通知 ResizeObserver */
function resizeTo(next: number) {
  height = next
  act(() => resized.forEach((fn) => fn()))
}

describe('message list when the phone keyboard opens', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(true)
    height = 800
    top = 0
    resized = []
    fakeLayout()
    useMessageStore.getState().reset()
    useMessageStore.getState().merge('c1', [message(1), message(2), message(3)], { loaded: true, hasOlder: false, syncSeq: 3 })
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(Element.prototype, name, descriptor)
    }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stays at the newest message when the list gets shorter and taller', () => {
    show()
    expect(top).toBe(CONTENT - 800)
    resizeTo(400)
    expect(top).toBe(CONTENT - 400)
    resizeTo(800)
    expect(top).toBe(CONTENT - 800)
  })

  it('keeps the messages just above the input in place when scrolled up', () => {
    const { container } = show()
    const list = container.querySelector('.msg-scroll')!
    top = 500
    fireEvent.scroll(list)
    // 下边原来在 1300：键盘弹出后列表矮了 400，往下滚 400，下边还是 1300
    resizeTo(400)
    expect(top).toBe(900)
    resizeTo(800)
    expect(top).toBe(500)
  })
})
