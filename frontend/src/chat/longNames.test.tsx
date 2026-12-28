import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubViewport } from '../test/media'

// 真名最长 80 字。一行放不下的地方靠 CSS 省略号（.name-clip），DOM 里还是全名，鼠标停上去 title 也是全名；
// 成员页这种完整列出来的地方用 .name-wrap 换行
const LONG = 'HONG MING SOON BIN ABDUL RAHMAN BIN ISMAIL AL-HAFIZ WONG KAR WAI LEE CHONG WEI TAN'.slice(0, 80)

const conversation = (over: Record<string, unknown>) => ({
  teamId: '123',
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 1,
  lastReadSeq: 1,
  unreadCount: 0,
  lastMessageAt: null,
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  notifyLevel: 'all',
  ...over,
})

const channels = [conversation({ id: 'c1', type: 'channel', name: 'General', isDefault: true, memberIds: ['u1', 'u2', 'u3'] })]
const chats = [conversation({ id: 'c2', teamId: null, type: 'dm', name: null, memberIds: ['u1', 'u2'] })]

const members = [
  { userId: 'u1', displayName: 'Ana', email: null, role: 'admin', joinedAt: '2026-12-01T00:00:00Z' },
  { userId: 'u2', displayName: LONG, email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z' },
  { userId: 'u3', displayName: 'kirito', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z' },
]

const message = {
  id: 'm1',
  conversationId: 'c1',
  seq: 1,
  updatedSeq: 1,
  senderId: 'u2',
  clientMsgId: 'x1',
  body: 'hello everyone',
  replyToId: null,
  replyTo: null,
  mentionIds: [],
  mentionsAll: false,
  reactions: [{ emoji: '👍', userIds: ['u2', 'u3'] }],
  attachments: [],
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-12-03T09:45:00Z',
}

const hit = {
  messageId: 'm1',
  conversationId: 'c1',
  teamId: '123',
  seq: 1,
  senderId: 'u2',
  body: 'hello everyone',
  fileName: null,
  createdAt: '2026-12-03T09:45:00Z',
}

// 桌面版的桥在模块加载时读取（bridge.ts），所以先放好（或拿掉）桥，再重新加载路由
async function renderApp(path: string, desktop = false, phone = false) {
  if (desktop) {
    vi.stubGlobal('chatDesktop', {
      setUnreadCount: vi.fn(),
      notify: vi.fn(),
      onNavigate: vi.fn(() => () => {}),
      getAutostart: vi.fn(async () => true),
      setAutostart: vi.fn(async () => true),
      getInfo: vi.fn(async () => ({ version: '0.1.0', packaged: false })),
      setTitleBarTheme: vi.fn(),
    })
  }
  // jsdom 没有 matchMedia，团队首页要用（手机 / 电脑布局）
  stubViewport(phone)
  vi.resetModules()
  const i18n = (await import('../i18n')).default
  await i18n.changeLanguage('zh')
  const { renderAt } = await import('../test/render')
  return renderAt(path, (url) => {
    if (url === '/api/me') {
      return { status: 200, body: { id: 'u1', email: 'a@example.com', displayName: 'Ana', policyAccepted: true, theme: 'dark' } }
    }
    if (url === '/api/teams') return { status: 200, body: [{ id: '123', name: 'IT', role: 'admin', memberCount: 3 }] }
    if (url.startsWith('/api/teams/123/conversations')) return { status: 200, body: channels }
    if (url.startsWith('/api/teams/123/members')) return { status: 200, body: members }
    if (url === '/api/chats') return { status: 200, body: chats }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.startsWith('/api/users?ids=')) {
      return { status: 200, body: members.map((m) => ({ id: m.userId, displayName: m.displayName, email: 'x@example.com', avatarUrl: null, active: true })) }
    }
    if (url.startsWith('/api/search')) return { status: 200, body: { results: [hit], hasMore: false } }
    if (url.startsWith('/api/conversations/c1/messages')) {
      return { status: 200, body: { messages: [message], hasMore: false, syncSeq: 1 } }
    }
    if (url.startsWith('/api/conversations/')) return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-01' } }
    return { status: 404, body: { code: 'unknown' } }
  })
}

/** 等某个选择器下出现写着全名的元素 */
async function findName(selector: string) {
  let found: HTMLElement | undefined
  await waitFor(() => {
    found = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.includes(LONG))
    expect(found).toBeDefined()
  })
  return found!
}

/** 全名还在文字里（不用 JS 截断），title 是全名，靠 .name-clip 显示省略号 */
function expectClipped(el: HTMLElement, text = LONG) {
  expect(el.textContent).toBe(text)
  expect(el).toHaveAttribute('title', LONG)
  expect(el).toHaveClass('name-clip')
}

describe('long names', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('message author keeps the full name', async () => {
    await renderApp('/t/123/c/c1')
    expectClipped(await findName('.msg-author'))
  })

  it('reactions list the full names in the hover card', async () => {
    await renderApp('/t/123/c/c1')
    // 发送人的名字现在也是按钮（点开资料卡），右边详情面板的成员里也有他；这里要的是下面的表情按钮
    const button = await waitFor(() => {
      const found = screen.getAllByRole('button', { name: new RegExp(`${LONG}`) }).find((b) => !b.closest('.msg-author') && !b.closest('.member-groups'))
      if (!found) throw new Error('reaction not shown yet')
      return found
    })
    fireEvent.mouseEnter(button)
    const card = await waitFor(() => {
      const el = document.querySelector('.reactors-card')
      if (!el) throw new Error('card not shown yet')
      return el
    })
    expect(card.querySelector('.reactor-name')).toHaveTextContent(LONG)
  })

  it('conversation list item', async () => {
    await renderApp('/chat/c/c2')
    const item = await findName('.convo-name')
    // 私聊后面跟着读屏用的「在线 / 离线」，看得见的部分就是全名
    const visible = [...item.childNodes].filter((n) => !(n instanceof HTMLElement && n.classList.contains('visually-hidden')))
    expect(visible.map((n) => n.textContent).join('')).toBe(LONG)
    expect(item).toHaveAttribute('title', LONG)
    expect(item).toHaveClass('name-clip')
  })

  it('conversation header', async () => {
    await renderApp('/chat/c/c2')
    expectClipped(await findName('.convo-title'))
  })

  it('mention picker', async () => {
    await renderApp('/t/123/c/c1')
    const box = await screen.findByRole('combobox', { name: /General/ })
    fireEvent.change(box, { target: { value: '@HONG' } })
    expectClipped(await findName('.mention-name'))
  })

  it('search hit sender', async () => {
    await renderApp('/search?q=hello')
    expectClipped(await findName('.search-result-sender'))
  })

  it('title bar option', async () => {
    await renderApp('/t/123/members', true)
    const box = await screen.findByRole('combobox', { name: '搜索同事、消息和文件名' })
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: 'HONG' } })
    expectClipped(await findName('.titlebar-option-text'))
  })

  it('members page on desktop: the list shortens, the pop-up person card shows the whole name', async () => {
    await renderApp('/t/123/members')
    // 名单里一行放不下就省略（鼠标停上去看全名），点开后资料卡里换行显示全名
    const item = await findName('.team-members-page .group-member-name')
    expect(item).toHaveClass('name-clip')
    fireEvent.click(item.closest('button')!)
    const card = await findName('.person-dialog .person-card-name')
    expect(card).toHaveClass('name-wrap')
  })

  it('members page wraps', async () => {
    // 手机上还是成员表格
    await renderApp('/t/123/members', false, true)
    const name = await findName('table.rows .name-wrap')
    expect(name).not.toHaveClass('name-clip')
    // 表格里写着名字的地方都不省略
    const row = name.closest('tr')!
    expect(row.querySelector('.name-clip')).toBeNull()
  })
})
