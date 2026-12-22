import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey } from '../api/account'
import { chatsKey } from '../api/conversations'
import type { Conversation, Message } from '../api/types'
import i18n from '../i18n'
import { MessageList } from './MessageList'
import { useMessageStore } from './messageStore'

// 打开会话先滚到了底，之后最后几条里的图片、视频才加载完，把内容撑高：
// 在底部时要跟着停在最底下（不然最后一张图只露出上半截，被输入框挡住）；往上翻着看历史时不能被拉回底部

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

const message = (seq: number, image = false): Message =>
  ({
    id: `m${seq}`,
    conversationId: 'c1',
    seq,
    updatedSeq: seq,
    senderId: seq === 3 ? 'u1' : 'u2',
    clientMsgId: `x${seq}`,
    body: image ? '' : `第 ${seq} 条`,
    replyToId: null,
    replyTo: null,
    mentionIds: [],
    mentionsAll: false,
    reactions: [],
    attachments: image
      ? [{ id: `a${seq}`, fileName: 'image.png', contentType: 'image/png', size: 1000, image: true, thumbnail: true, width: null, height: null }]
      : [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-07T09:45:00Z',
    systemEvent: null,
  }) as unknown as Message

const conversation = (unread = 0): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: true,
  isDefault: false,
  lastSeq: 3,
  lastReadSeq: 3 - unread,
  unreadCount: unread,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
})

// jsdom 不排版：列表高度、内容高度、滚动位置由这里假装，滚动位置像浏览器一样夹在 0 和最底之间
const HEIGHT = 800
let content = 2000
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
      return isList(this) ? HEIGHT : 0
    },
  })
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      return isList(this) ? content : 0
    },
  })
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return isList(this) ? top : 0
    },
    set(this: Element, value: number) {
      if (isList(this)) top = Math.max(0, Math.min(value, content - HEIGHT))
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

function show(unread = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(meKey, me)
  client.setQueryData(chatsKey, [conversation(unread)])
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageList conversation={conversation(unread)} title="王芳" members={members} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** 图片加载完：内容变高，浏览器通知 ResizeObserver（滚动位置不会自己变） */
function imagesLoaded(grow: number) {
  content += grow
  act(() => resized.forEach((fn) => fn()))
}

describe('message list when images at the bottom finish loading', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    content = 2000
    top = 0
    resized = []
    fakeLayout()
    useMessageStore.getState().reset()
    useMessageStore.getState().merge('c1', [message(1), message(2, true), message(3, true)], { loaded: true, hasOlder: false, syncSeq: 3 })
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(Element.prototype, name, descriptor)
    }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stays at the very bottom when the last images make the list taller', () => {
    show()
    expect(top).toBe(2000 - HEIGHT)
    imagesLoaded(300)
    expect(top).toBe(2300 - HEIGHT)
    imagesLoaded(200)
    expect(top).toBe(2500 - HEIGHT)
  })

  // 滚到底的 scroll 事件要等下一帧才来，图片可能抢在它前面撑高了：不能当成人往上翻了
  it('stays at the bottom when the images grow before the scroll event arrives', () => {
    const { container, queryByRole } = show()
    content += 600
    fireEvent.scroll(container.querySelector('.msg-scroll')!)
    act(() => resized.forEach((fn) => fn()))
    expect(top).toBe(2600 - HEIGHT)
    expect(queryByRole('button', { name: '回到最新消息' })).toBeNull()
    imagesLoaded(300)
    expect(top).toBe(2900 - HEIGHT)
  })

  it('does not pull someone reading older messages back down', () => {
    const { container } = show()
    top = 400
    fireEvent.scroll(container.querySelector('.msg-scroll')!)
    imagesLoaded(300)
    expect(top).toBe(400)
  })

  // 像 Telegram：不在最底下（比如点置顶跳到了很早的消息）右下角就有「↓」，点了回到最新
  it('scrolled up shows the go-to-latest button, which goes back to the bottom', () => {
    const scrolls: number[] = []
    Element.prototype.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
      const to = typeof options === 'number' ? options : (options?.top ?? 0)
      scrolls.push(top)
      this.scrollTop = to
    } as Element['scrollTo']
    const { container, getByRole, queryByRole } = show()
    const list = container.querySelector('.msg-scroll')!
    expect(queryByRole('button', { name: '回到最新消息' })).toBeNull()
    content = 20000
    top = 0
    fireEvent.scroll(list)
    fireEvent.click(getByRole('button', { name: '回到最新消息' }))
    // 离得很远：先一下跳到只差一屏的地方，再平滑滚完
    expect(scrolls).toEqual([20000 - HEIGHT * 2])
    expect(top).toBe(20000 - HEIGHT)
    fireEvent.scroll(list)
    expect(queryByRole('button', { name: '回到最新消息' })).toBeNull()
    delete (Element.prototype as Partial<Element>).scrollTo
  })

  it('stays at the new-messages line when opened there', () => {
    // 有两条没读：打开时停在「新消息」分隔线（jsdom 不排版，算出来是 0），下面的图片加载完不能把人拉到最底下
    const { container } = show(2)
    expect(container.querySelector('.unread-divider')).not.toBeNull()
    expect(top).toBe(0)
    imagesLoaded(300)
    expect(top).toBe(0)
  })
})
