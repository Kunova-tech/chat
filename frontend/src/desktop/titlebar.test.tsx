import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const conversation = (over: Record<string, unknown>) => ({
  teamId: '123',
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  notifyLevel: 'all',
  ...over,
})

const channels = [conversation({ id: 'c1', type: 'channel', name: 'General', isDefault: true, memberIds: ['u1', 'u2'] })]
// 私聊不属于团队
const chats = [conversation({ id: 'c2', teamId: null, type: 'dm', name: null, memberIds: ['u1', 'u2'] })]
const people = [
  { id: 'u1', displayName: 'Ana', email: 'a@example.com', avatarUrl: null, active: true },
  { id: 'u2', displayName: 'kirito', email: 'k@example.com', avatarUrl: null, active: true },
]

// 通讯录（不含自己）：kirito 已经有私聊，Kim 还没聊过
const colleagues = [
  { id: 'u2', displayName: 'kirito', email: 'k@example.com', avatarUrl: null, active: true },
  { id: 'u3', displayName: 'Kim Lee', email: 'kim@example.com', avatarUrl: null, active: true },
]
const chatWithKim = conversation({ id: 'c9', teamId: null, type: 'dm', name: null, memberIds: ['u1', 'u3'] })

const members = [
  { userId: 'u1', displayName: 'Ana', email: null, role: 'admin', joinedAt: '2026-12-01T00:00:00Z' },
  { userId: 'u2', displayName: 'kirito', email: null, role: 'member', joinedAt: '2026-12-01T00:00:00Z' },
]

const pdfHit = {
  messageId: 'm1',
  conversationId: 'c2',
  seq: 7,
  senderId: 'u2',
  body: '',
  teamId: null,
  fileName: 'Public Holiday 2027.pdf',
  createdAt: '2026-12-03T09:45:00Z',
}

// 桌面版的桥在模块加载时读取（bridge.ts），所以先放好假的桥，再重新加载路由
async function renderInDesktop(
  path: string,
  bridge: Record<string, unknown>,
  signedIn = true,
  lists = { chats, channels },
  openChatStatus = 201,
) {
  vi.stubGlobal('chatDesktop', bridge)
  // jsdom 没有 matchMedia，团队首页要用（手机 / 电脑布局）
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.resetModules()
  const i18n = (await import('../i18n')).default
  await i18n.changeLanguage('zh')
  const { renderAt } = await import('../test/render')
  return renderAt(path, (url, init) => {
    if (url === '/api/me' && !signedIn) return { status: 401, body: { code: 'unauthenticated' } }
    if (url === '/api/me') {
      return { status: 200, body: { id: 'u1', email: 'a@example.com', displayName: 'Ana', policyAccepted: true, theme: 'dark' } }
    }
    if (url === '/api/teams') return { status: 200, body: [{ id: '123', name: 'IT', role: 'member', memberCount: 2 }] }
    if (url.startsWith('/api/teams/123/conversations')) return { status: 200, body: lists.channels }
    if (url.startsWith('/api/teams/123/members')) return { status: 200, body: members }
    if (url === '/api/chats' && init?.method === 'POST') {
      return openChatStatus === 201 ? { status: 201, body: chatWithKim } : { status: openChatStatus, body: { code: 'unknown' } }
    }
    if (url === '/api/chats') return { status: 200, body: lists.chats }
    if (url.startsWith('/api/users?query=')) {
      const q = (new URL(url, 'http://x').searchParams.get('query') ?? '').toLowerCase()
      return { status: 200, body: colleagues.filter((c) => c.displayName.toLowerCase().includes(q) || c.email.includes(q)) }
    }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.startsWith('/api/users?ids=')) return { status: 200, body: people }
    if (url.startsWith('/api/search')) {
      const q = new URL(url, 'http://x').searchParams.get('q') ?? ''
      return { status: 200, body: { results: q.toLowerCase().includes('public') ? [pdfHit] : [], hasMore: false } }
    }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-01' } }
    return { status: 404, body: { code: 'unknown' } }
  })
}

const newBridge = () => ({
  setUnreadCount: vi.fn(),
  notify: vi.fn(),
  onNavigate: vi.fn(() => () => {}),
  getAutostart: vi.fn(async () => true),
  setAutostart: vi.fn(async () => true),
  getInfo: vi.fn(async () => ({ version: '0.1.0', packaged: false })),
  setTitleBarTheme: vi.fn(),
})

const searchBox = () => screen.findByRole('combobox', { name: '搜索同事、消息和文件名' })

function type(box: HTMLElement, text: string) {
  fireEvent.focus(box)
  fireEvent.change(box, { target: { value: text } })
}

const searchCalls = (fetchMock: { mock: { calls: unknown[][] } }) =>
  fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/api/search'))

describe('desktop title bar', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.documentElement.dataset.theme = 'dark'
  })

  it('searches straight from the title bar: type, press Enter, results show below', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'hello')
    fireEvent.keyDown(box, { key: 'Enter' })

    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
    expect(router.state.location.search).toBe('?q=hello')
    // 搜索页上不再有第二个搜索框，顶部的框里还是搜的词
    expect(await screen.findByText('没有找到和「hello」有关的消息。换个词试试。')).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(box).toHaveValue('hello')
  })

  it('empties the box when leaving the search page, and Ctrl+K puts the cursor in it', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    await act(() => router.navigate('/search?q=hello'))
    await waitFor(() => expect(box).toHaveValue('hello'))
    await act(() => router.navigate('/t/123/members'))
    await waitFor(() => expect(box).toHaveValue(''))
    expect(box).not.toHaveFocus()

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(box).toHaveFocus()
    expect(router.state.location.pathname).toBe('/t/123/members')
  })

  it('shows matching chats right away', async () => {
    await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'kir')
    const list = await screen.findByRole('listbox')
    expect(within(list).getByRole('option', { name: /kirito/ })).toBeInTheDocument()
    expect(within(list).queryByRole('option', { name: /General/ })).not.toBeInTheDocument()
    expect(box).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows colleagues by name after a pause, without repeating someone already listed as a chat', async () => {
    await renderInDesktop('/t/123/members', newBridge())

    type(await searchBox(), 'ki')
    const list = await screen.findByRole('listbox')
    const kim = await within(list).findByRole('option', { name: /Kim Lee/ })
    expect(kim).toHaveTextContent('kim@example.com')
    expect(within(list).getByText('同事')).toBeInTheDocument()
    // kirito 已经在「会话」里，不再出现在「同事」里
    expect(within(list).getAllByRole('option', { name: /kirito/ })).toHaveLength(1)
  })

  it('clicking a colleague opens a chat with them, then closes the list and empties the box', async () => {
    const { router, fetchMock } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'kim')
    const kim = await screen.findByRole('option', { name: /Kim Lee/ })
    fireEvent.mouseDown(kim)
    fireEvent.click(kim)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/c9'))
    const post = fetchMock.mock.calls.find(([url, init]) => url === '/api/chats' && init?.method === 'POST')
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ userIds: ['u3'] })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(box).toHaveValue('')
  })

  it('keeps the list open and says so when the chat cannot be opened', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge(), true, { chats, channels }, 500)

    const box = await searchBox()
    type(box, 'kim')
    const kim = await screen.findByRole('option', { name: /Kim Lee/ })
    fireEvent.click(kim)

    expect(await screen.findByRole('alert')).toHaveTextContent('没能打开私聊，请再点一次。')
    expect(router.state.location.pathname).toBe('/t/123/members')
    expect(box).toHaveValue('kim')
  })

  it('only searches after a pause, once, for the last words', async () => {
    const { fetchMock } = await renderInDesktop('/t/123/members', newBridge())
    const box = await searchBox()

    // 页面画好以后才接管时钟，而且不跟着真实时间走：电脑忙时打字和检查之间真的过了 300 毫秒，也不会提前搜
    vi.useFakeTimers()
    type(box, 'p')
    type(box, 'pu')
    type(box, 'pub')
    await act(() => vi.advanceTimersByTimeAsync(250))
    expect(searchCalls(fetchMock)).toEqual([])
    await act(() => vi.advanceTimersByTimeAsync(150))
    vi.useRealTimers()
    await waitFor(() => expect(searchCalls(fetchMock)).toEqual(['/api/search?q=pub&limit=8']))
  })

  it('encodes the words in the request', async () => {
    const { fetchMock } = await renderInDesktop('/t/123/members', newBridge())

    type(await searchBox(), 'a&b')
    await waitFor(() => expect(searchCalls(fetchMock)).toEqual(['/api/search?q=a%26b&limit=8']))
  })

  // 2026-12 改版草图：下拉上面一排分类，Tab 依次换（Shift+Tab 往回），点了也换
  it('has categories on top that Tab and clicks switch', async () => {
    await renderInDesktop('/t/123/members', newBridge())
    const box = await searchBox()
    type(box, 'pub')
    const cats = await screen.findByRole('group', { name: '搜索分类' })
    const pressed = () => within(cats).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')?.firstChild?.textContent
    expect(pressed()).toBe('全部')
    fireEvent.keyDown(box, { key: 'Tab' })
    expect(pressed()).toBe('消息')
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true })
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true })
    expect(pressed()).toBe('频道')
    fireEvent.click(within(cats).getByRole('button', { name: /^文件/ }))
    expect(pressed()).toBe('文件')
  })

  it('clicking a message or file opens it, then closes the list and empties the box', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'public')
    const hit = await screen.findByRole('option', { name: /Public Holiday 2027\.pdf/ })
    fireEvent.mouseDown(hit)
    fireEvent.click(hit)

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/c2'))
    expect(router.state.location.search).toBe('?m=m1&seq=7')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(box).toHaveValue('')
  })

  it('keyboard picks a row; Enter with nothing picked opens all results', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'kir')
    const chat = await screen.findByRole('option', { name: /kirito/ })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(box).toHaveAttribute('aria-activedescendant', chat.id)
    expect(chat).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/c/c2'))

    type(box, 'public')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
    expect(router.state.location.search).toBe('?q=public')
  })

  it('has a last row that opens all results', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    type(await searchBox(), 'kir')
    const all = await screen.findByRole('option', { name: '查看「kir」的全部结果' })
    fireEvent.mouseDown(all)
    fireEvent.click(all)
    await waitFor(() => expect(router.state.location.search).toBe('?q=kir'))
  })

  it('Escape closes the list first, then leaves the box', async () => {
    await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    box.focus()
    type(box, 'kir')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(box).toHaveFocus()
    expect(box).toHaveValue('kir')

    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box).not.toHaveFocus()
  })

  it('keeps the picked row picked when message results arrive later', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'public')
    // 还在等结果时只有「全部结果」一行；先选中它
    const all = await screen.findByRole('option', { name: '查看「public」的全部结果' })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(all).toHaveAttribute('aria-selected', 'true')

    // 消息结果到了，排在它前面；选中的还是「全部结果」
    await screen.findByRole('option', { name: /Public Holiday 2027\.pdf/ })
    expect(screen.getByRole('option', { name: '查看「public」的全部结果' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.search).toBe('?q=public'))
  })

  it('leaves Enter and arrows to the Chinese input method while it is still composing', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'kir')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box, { key: 'ArrowDown', isComposing: true })
    expect(box).not.toHaveAttribute('aria-activedescendant')
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
    expect(router.state.location.pathname).toBe('/t/123/members')
  })

  it('tells screen readers what it found', async () => {
    await renderInDesktop('/t/123/members', newBridge())

    type(await searchBox(), 'public')
    const bar = screen.getByRole('banner', { name: 'Chat' })
    await waitFor(() => expect(within(bar).getByRole('status')).toHaveTextContent('0 个会话，0 位同事，1 条消息'))
  })

  it('makes full-screen viewers leave room for the title bar', async () => {
    await renderInDesktop('/t/123/members', newBridge())

    await searchBox()
    expect(document.documentElement).toHaveClass('has-titlebar')
  })

  it('only a shell with see-through window buttons gets the see-through title bar', async () => {
    await renderInDesktop('/t/123/members', newBridge())
    await searchBox()
    expect(document.documentElement).not.toHaveClass('has-clear-titlebar')
    cleanup()

    await renderInDesktop('/t/123/members', { ...newBridge(), titleBarClear: true })
    await searchBox()
    expect(document.documentElement).toHaveClass('has-clear-titlebar')
  })

  it('closes the list and empties the box when the team changes', async () => {
    const { router } = await renderInDesktop('/t/123/members', newBridge())

    const box = await searchBox()
    type(box, 'kir')
    await screen.findByRole('listbox')
    await act(() => router.navigate('/t/456'))
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
    const next = screen.queryByRole('combobox', { name: '搜索同事、消息和文件名' })
    if (next) expect(next).toHaveValue('')
  })

  it('is there on the chats page too, and searches everywhere from there', async () => {
    const { router } = await renderInDesktop('/chat', newBridge())

    const box = await searchBox()
    type(box, 'hello')
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
  })

  it('unreadCountsChatsAndChannels: the taskbar badge adds chats and channels, skipping muted ones', async () => {
    const bridge = newBridge()
    await renderInDesktop('/chat', bridge, true, {
      chats: [
        conversation({ id: 'c2', teamId: null, type: 'dm', memberIds: ['u1', 'u2'], unreadCount: 2 }),
        conversation({ id: 'c3', teamId: null, type: 'group', memberIds: ['u1', 'u2'], unreadCount: 5, notifyLevel: 'none' }),
      ],
      channels: [conversation({ id: 'c1', type: 'channel', name: 'General', memberIds: ['u1', 'u2'], unreadCount: 3 })],
    })

    await waitFor(() => expect(bridge.setUnreadCount).toHaveBeenLastCalledWith(5))
  })

  it('has no search box on the calendar; Ctrl+K there opens the search page, which keeps the box', async () => {
    const { router } = await renderInDesktop('/calendar', newBridge())

    expect(await screen.findByRole('banner', { name: 'Chat' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '搜索同事、消息和文件名' })).not.toBeInTheDocument()
    // 应用外框要等登录信息回来才挂上，挂上之前按的键没人接
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
      expect(router.state.location.pathname).toBe('/search')
    })
    expect(await searchBox()).toBeInTheDocument()
  })

  it('is there on the login page too, without a search box', async () => {
    await renderInDesktop('/login', newBridge(), false)

    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
    expect(screen.getByRole('banner', { name: 'Chat' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '搜索同事、消息和文件名' })).not.toBeInTheDocument()
  })

  it('tells the shell the theme, and again when it changes', async () => {
    const bridge = newBridge()
    document.documentElement.dataset.theme = 'dark'
    await renderInDesktop('/t/123/members', bridge)

    await waitFor(() => expect(bridge.setTitleBarTheme).toHaveBeenCalledWith('dark'))
    document.documentElement.dataset.theme = 'light'
    await waitFor(() => expect(bridge.setTitleBarTheme).toHaveBeenCalledWith('light'))
  })

  it('is not drawn by an older shell that keeps the Windows title bar', async () => {
    const bridge: Record<string, unknown> = newBridge()
    delete bridge.setTitleBarTheme
    await renderInDesktop('/t/123/members', bridge)

    await screen.findAllByText('IT')
    expect(screen.queryByRole('banner', { name: 'Chat' })).not.toBeInTheDocument()
  })
})
