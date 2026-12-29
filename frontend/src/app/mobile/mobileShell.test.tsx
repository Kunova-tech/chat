import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me, Team } from '../../api/types'
import i18n from '../../i18n'
import { stubViewport } from '../../test/media'
import { renderAt } from '../../test/render'
import { appVersion } from '../../lib/version'
import { pickTeam } from '../../teams/currentTeam'
import { mobileScreen } from './screens'

// 手机外框（宽度 ≤ 760px 且不是桌面版）：顶部栏、底部「聊天 / 团队 / 日历 / 更多」、头像菜单、团队页、更多页

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

const conversation = (patch: Partial<Conversation>): Conversation => ({
  id: 'x',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

const people = [
  { id: 'u1', displayName: 'Ana', email: 'ana@kunzz.example', avatarUrl: null, active: true },
  { id: 'u2', displayName: '王芳', email: 'wang@kunzz.example', avatarUrl: null, active: true },
  { id: 'u3', displayName: '李娜', email: 'li@kunzz.example', avatarUrl: null, active: true },
]

const team = (patch: Partial<Team> = {}): Team => ({ id: 't1', name: 'IT', role: 'member', memberCount: 2, ...patch })
const general = conversation({ id: 'c1', teamId: 't1', type: 'channel', name: 'General', isDefault: true })

interface Backend {
  me?: Me
  teams?: Team[]
  chats?: Conversation[]
  /** 团队 id -> 频道 */
  channels?: Record<string, Conversation[]>
}

function backend(opts: Backend = {}) {
  const teams = opts.teams ?? [team()]
  const channels = opts.channels ?? { t1: [general] }
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me' && method === 'PATCH') return { status: 200, body: { ...(opts.me ?? me()), ...JSON.parse(String(init?.body)) } }
    if (url === '/api/me') return { status: 200, body: opts.me ?? me() }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/auth/logout') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams' && method === 'GET') return { status: 200, body: teams }
    if (url === '/api/teams' && method === 'POST') return { status: 201, body: { id: 't9', name: 'Ops', role: null, memberCount: 0 } }
    if (url === '/api/chats' && method === 'GET') return { status: 200, body: opts.chats ?? [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/me/presence' && method === 'PUT') return { status: 200, body: JSON.parse(String(init?.body)) }
    if (url === '/api/me/presence') return { status: 200, body: { status: 'auto' } }
    if (url === '/api/notifications/settings') {
      const quiet = { quietEnabled: false, quietFrom: '22:00', quietTo: '08:00', quietDaysEnabled: false, quietDays: [] }
      return { status: 200, body: { ...quiet, timeZone: 'UTC' } }
    }
    if (url === '/api/admin/teams') {
      return { status: 200, body: teams.map((x) => ({ id: x.id, name: x.name, memberCount: x.memberCount, leaders: [] })) }
    }
    if (u.pathname === '/api/users' && u.searchParams.has('ids')) {
      const ids = u.searchParams.get('ids')!.split(',')
      return { status: 200, body: people.filter((p) => ids.includes(p.id)) }
    }
    if (u.pathname === '/api/users') return { status: 200, body: people.filter((p) => p.id !== 'u1') }
    const conv = /^\/api\/teams\/([^/]+)\/conversations/.exec(url)
    if (conv) return { status: 200, body: channels[conv[1]] ?? [] }
    if (/^\/api\/teams\/[^/]+\/members/.test(url)) return { status: 200, body: [] }
    if (url.startsWith('/api/conversations/') && url.includes('/messages') && method === 'GET') {
      return { status: 200, body: { messages: [], hasMore: false, syncSeq: 0 } }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const tabBar = () => screen.findByRole('navigation', { name: '主导航' })

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('mobile shell', () => {
  it('mobileShowsTabBarNotRail', async () => {
    stubViewport(true)
    renderAt(
      '/chat',
      backend({ chats: [conversation({ id: 'd1', unreadCount: 2 })], channels: { t1: [{ ...general, unreadCount: 3 }] } }),
    )
    const nav = await tabBar()
    await waitFor(() => expect(within(nav).getByRole('link', { name: '聊天 条未读' })).toHaveAttribute('aria-current', 'page'))
    await waitFor(() => expect(within(nav).getByRole('link', { name: '团队 条未读' })).toHaveTextContent('3'))
    expect(within(nav).getByRole('link', { name: '日历' })).toHaveAttribute('href', '/calendar')
    expect(within(nav).getByRole('link', { name: '更多' })).toBeInTheDocument()
    // 五项，顺序和电脑竖栏一样：聊天 / 团队 / 日历 / 动态 / 更多
    expect(within(nav).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/chat',
      '/teams',
      '/calendar',
      '/activity',
      '/more',
    ])
    expect(screen.queryByRole('navigation', { name: '聊天和团队' })).not.toBeInTheDocument()
  })

  it('conversationHidesBars', async () => {
    stubViewport(true)
    renderAt('/chat/c/d1', backend({ chats: [conversation({ id: 'd1' })] }))
    expect(await screen.findByRole('heading', { level: 1, name: '王芳' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '打开我的菜单' })).not.toBeInTheDocument()
  })

  it('desktopWidthKeepsTheRail', async () => {
    stubViewport(false)
    renderAt('/chat', backend())
    expect(await screen.findByRole('navigation', { name: '聊天和团队' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
  })

  it('crossingBreakpointKeepsTheConversation', async () => {
    const media = stubViewport(true)
    const { router } = renderAt('/chat/c/d1', backend({ chats: [conversation({ id: 'd1' })] }))
    const box = await screen.findByPlaceholderText('发消息给 王芳')
    fireEvent.change(box, { target: { value: '草稿' } })
    act(() => media.setMobile(false))
    expect(await screen.findByRole('navigation', { name: '聊天和团队' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/chat/c/d1')
    expect(await screen.findByPlaceholderText('发消息给 王芳')).toHaveValue('草稿')
  })

  it('mobileScreenRules', () => {
    expect(mobileScreen('/activity')).toEqual({ kind: 'tab', tab: 'activity', titleKey: 'mobile.tabs.activity' })
    expect(mobileScreen('/activity/c/d1')).toEqual({ kind: 'conversation' })
    expect(mobileScreen('/activity/t/t1/c/c1')).toEqual({ kind: 'conversation' })
    expect(mobileScreen('/chat')).toEqual({ kind: 'tab', tab: 'chats', titleKey: 'mobile.tabs.chats' })
    expect(mobileScreen('/teams')).toEqual({ kind: 'tab', tab: 'teams', titleKey: 'mobile.tabs.teams' })
    expect(mobileScreen('/calendar')).toEqual({ kind: 'tab', tab: 'calendar', titleKey: 'mobile.tabs.calendar' })
    expect(mobileScreen('/more')).toEqual({ kind: 'tab', tab: 'more', titleKey: 'mobile.tabs.more' })
    expect(mobileScreen('/search')).toEqual({ kind: 'sub', titleKey: 'search.title', back: '/chat', searchSlot: true })
    expect(mobileScreen('/settings/profile')).toEqual({ kind: 'sub', titleKey: 'profile.title', back: '/more' })
    expect(mobileScreen('/settings/notifications')).toEqual({ kind: 'sub', titleKey: 'settings.notifications', back: '/more' })
    expect(mobileScreen('/settings/about')).toEqual({ kind: 'sub', titleKey: 'settings.about', back: '/more' })
    expect(mobileScreen('/chat/c/d1')).toEqual({ kind: 'conversation' })
    expect(mobileScreen('/t/t1/c/c1')).toEqual({ kind: 'conversation' })
    expect(mobileScreen('/t/t1/members')).toEqual({ kind: 'sub', titleKey: 'teams.nav.members', back: '/teams' })
    expect(mobileScreen('/t/t1/manage')).toEqual({ kind: 'sub', titleKey: 'teams.manage', back: '/teams' })
    expect(mobileScreen('/admin')).toEqual({ kind: 'sub', titleKey: 'admin.title', back: '/more' })
    expect(mobileScreen('/platform')).toEqual({ kind: 'sub', titleKey: 'platform.title', back: '/more' })
  })

  it('backAndTabSwitchKeepEachListsScroll', async () => {
    stubViewport(true)
    const { router } = renderAt('/chat', backend({ chats: [conversation({ id: 'd1' })] }))
    await screen.findByRole('link', { name: /王芳/ })
    // jsdom 不排版：滚动区换成一个记得住值的 scrollTop（真浏览器里换页时会被压回 0，下面手动模拟）
    const main = document.getElementById('main')!
    let top = 0
    Object.defineProperty(main, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v
      },
    })
    const scrollTo = (v: number) => {
      top = v
      fireEvent.scroll(main)
    }
    scrollTo(400)

    // 点进会话：列表卸掉，滚动区被压回 0
    await act(() => router.navigate('/chat/c/d1'))
    scrollTo(0)
    // 返回：回到原来的位置
    await act(() => router.navigate(-1))
    expect(router.state.location.pathname).toBe('/chat')
    expect(main.scrollTop).toBe(400)

    // 切到没来过的标签从最上面开始，切回来还是原来的位置
    await act(() => router.navigate('/more'))
    expect(main.scrollTop).toBe(0)
    // 滑完马上点底部标签：滚动事件还没来就换页了，也要记住
    top = 120
    fireEvent.click(within(await tabBar()).getByRole('link', { name: '聊天' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(main.scrollTop).toBe(400)
    await act(() => router.navigate('/more'))
    expect(main.scrollTop).toBe(120)
  })
})

describe('me drawer', () => {
  const openDrawer = async () => {
    fireEvent.click(await screen.findByRole('button', { name: '打开我的菜单' }))
    return screen.findByRole('dialog', { name: '我的菜单' })
  }

  it('drawerHasNameCardSettingsAndSignOutOnly', async () => {
    stubViewport(true)
    renderAt('/chat', backend({ me: me({ role: 'superadmin' }) }))
    const drawer = await openDrawer()
    const card = within(drawer).getByRole('link', { name: '个人资料' })
    expect(card).toHaveAttribute('href', '/settings/profile')
    expect(card).toHaveTextContent('Ana')
    expect(card).toHaveTextContent('ana@kunzz.example')
    // 通知、免打扰在「设置」（更多）里，抽屉里不重复
    expect(within(drawer).queryByRole('link', { name: '通知' })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('link', { name: '免打扰' })).not.toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: '设置' })).toHaveAttribute('href', '/more')
    expect(within(drawer).getByRole('button', { name: '退出登录' })).toBeInTheDocument()
    // 深浅色、语言、管理后台只在「更多」里
    expect(within(drawer).queryByRole('link', { name: '管理后台' })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('button', { name: /深浅色/ })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('button', { name: 'English' })).not.toBeInTheDocument()
  })

  // 像 Teams：抽屉里有「状态」一行，点了从下面弹出选项，选了就设好并收起
  it('drawerStatusRowSetsMyStatus', async () => {
    stubViewport(true)
    const { fetchMock } = renderAt('/chat', backend())
    const drawer = await openDrawer()
    fireEvent.click(await within(drawer).findByRole('button', { name: '设置状态：在线' }))
    const sheet = await screen.findByRole('dialog', { name: '设置状态' })
    const options = within(sheet).getAllByRole('radio')
    expect(options).toHaveLength(6)
    expect(within(sheet).getByRole('radio', { name: /^在线/ })).toHaveAttribute('aria-checked', 'true')
    expect(within(sheet).getByRole('radio', { name: /请勿打扰/ })).toHaveTextContent('不弹通知，来电不响铃')
    fireEvent.click(within(sheet).getByRole('radio', { name: /^忙碌/ }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/me/presence' && init?.method === 'PUT' && init.body === JSON.stringify({ status: 'busy' }),
        ),
      ).toBe(true),
    )
    expect(await within(drawer).findByRole('button', { name: '设置状态：忙碌' })).toBeInTheDocument()
  })

  it('drawerSettingsGoesToMoreAndCloses', async () => {
    stubViewport(true)
    const { router } = renderAt('/chat', backend())
    const drawer = await openDrawer()
    fireEvent.click(within(drawer).getByRole('link', { name: '设置' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/more'))
    expect(screen.queryByRole('dialog', { name: '我的菜单' })).not.toBeInTheDocument()
  })

  it('drawerLinkClosesTheDrawer', async () => {
    stubViewport(true)
    const { router } = renderAt('/chat', backend())
    const drawer = await openDrawer()
    fireEvent.click(within(drawer).getByRole('link', { name: '个人资料' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/profile'))
    expect(screen.queryByRole('dialog', { name: '我的菜单' })).not.toBeInTheDocument()
  })

  it('drawerSignOutGoesToLogin', async () => {
    stubViewport(true)
    const { router, fetchMock } = renderAt('/chat', backend())
    const drawer = await openDrawer()
    fireEvent.click(within(drawer).getByRole('button', { name: '退出登录' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/auth/logout' && init?.method === 'POST')).toBe(true)
  })
})

describe('profile has no notification settings', () => {
  it('oldNotificationsAnchorGoesToSettings', async () => {
    stubViewport(false)
    const { router } = renderAt('/profile#notifications', backend())
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/notifications'))
  })

  it('mobileProfileKeepsOnlyPersonalThings', async () => {
    stubViewport(true)
    renderAt('/profile', backend())
    expect(await screen.findByText('ana@kunzz.example')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '语言' })).not.toBeInTheDocument()
    expect(screen.queryByText('深浅色')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /已读回执/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '通知' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '免打扰' })).not.toBeInTheDocument()
  })

  it('desktopProfileHasNoReadReceiptSwitch', async () => {
    stubViewport(false)
    renderAt('/profile', backend())
    expect(await screen.findByText('ana@kunzz.example')).toBeInTheDocument()
    // 已读回执人人都有，没有开关（2026-12-18 去掉了）
    expect(screen.queryByRole('switch', { name: /已读回执/ })).not.toBeInTheDocument()
    // 开头那句说明去掉了
    expect(screen.queryByText(/改了以后你的其他设备马上跟着变/)).not.toBeInTheDocument()
  })

  // 电脑上设置是一整页（四块排成 2×2，没有中间一栏目录），点竖栏别的应用也能走
  it('desktopSettingsRailLeaves', async () => {
    stubViewport(false)
    const { router } = renderAt('/settings/profile', backend())
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeInTheDocument()
    const rail = screen.getByRole('navigation', { name: '聊天和团队' })
    fireEvent.click(within(rail).getByRole('link', { name: '日历' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/calendar'))
  })
})

describe('settings pages', () => {
  it('mobileNotificationsSubPageHasQuietHoursToo', async () => {
    stubViewport(true)
    renderAt('/settings/notifications', backend())
    expect(await screen.findByRole('heading', { name: '通知', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回' })).toHaveAttribute('href', '/more')
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
    // 免打扰在通知页下半；手机上没有电脑那排分页
    expect(await screen.findByRole('switch', { name: /每天定时免打扰/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '免打扰' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('oldQuietAddressOpensNotifications', async () => {
    stubViewport(true)
    const { router } = renderAt('/settings/quiet', backend())
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/notifications'))
  })

  it('mobileAboutShowsTheVersion', async () => {
    stubViewport(true)
    renderAt('/settings/about', backend())
    expect(await screen.findByRole('heading', { name: '关于', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('网页版本')).toBeInTheDocument()
    expect(screen.getByText(appVersion.commit)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回' })).toHaveAttribute('href', '/more')
  })

  // 2026-12 设计稿「二-1」：电脑上四块在同一页，顺序 个人资料、通知、外观、关于（2×2），没有中间一栏目录
  it('desktopSettingsShowsAllFourPartsOnOnePage', async () => {
    stubViewport(false)
    renderAt('/settings/notifications', backend())
    expect(await screen.findByRole('switch', { name: /每天定时免打扰/ })).toBeInTheDocument()
    const tiles = [...document.querySelectorAll('.settings-tile > h2')].map((h) => h.textContent)
    expect(tiles).toEqual(['个人资料', '通知', '外观', '关于'])
    expect(screen.getByText('ana@kunzz.example')).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: '主题' })).toBeInTheDocument()
    expect(await screen.findByText(appVersion.commit)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '设置分类' })).not.toBeInTheDocument()
  })

  it('desktopSettingsHasABackButton', async () => {
    stubViewport(false)
    const { router } = renderAt('/calendar', backend())
    await act(() => router.navigate('/settings'))
    fireEvent.click(await screen.findByRole('button', { name: '返回' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/calendar'))
    cleanup()
    // 直接打开设置、没有上一页：回「聊天」
    const direct = renderAt('/settings', backend())
    fireEvent.click(await screen.findByRole('button', { name: '返回' }))
    await waitFor(() => expect(direct.router.state.location.pathname).toBe('/chat'))
  })

  it('bareSettingsIsTheWholePageOnDesktopAndProfileOnPhones', async () => {
    stubViewport(false)
    const { router } = renderAt('/settings', backend())
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
    cleanup()
    stubViewport(true)
    const phone = renderAt('/settings', backend())
    await waitFor(() => expect(phone.router.state.location.pathname).toBe('/settings/profile'))
  })
})

describe('chats tab', () => {
  const chatLinks = () =>
    screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((href) => href?.startsWith('/chat/c/'))

  const threeChats = [
    conversation({ id: 'd1', unreadCount: 2, lastMessageAt: '2026-12-06T03:00:00Z' }),
    conversation({ id: 'd2', memberIds: ['u1', 'u3'], lastMessageAt: '2026-12-06T02:00:00Z' }),
    conversation({ id: 'g1', type: 'group', memberIds: ['u1', 'u2', 'u3'], lastMessageAt: '2026-12-06T01:00:00Z' }),
  ]

  it('chatFiltersNarrowTheList', async () => {
    stubViewport(true)
    renderAt('/chat', backend({ chats: threeChats }))
    const filters = await screen.findByRole('group', { name: '筛选聊天' })
    await waitFor(() => expect(chatLinks()).toEqual(['/chat/c/d1', '/chat/c/d2', '/chat/c/g1']))
    expect(within(filters).getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(filters).getByRole('button', { name: '未读' }))
    expect(chatLinks()).toEqual(['/chat/c/d1'])
    fireEvent.click(within(filters).getByRole('button', { name: '群聊' }))
    expect(chatLinks()).toEqual(['/chat/c/g1'])
    fireEvent.click(within(filters).getByRole('button', { name: '全部' }))
    expect(chatLinks()).toHaveLength(3)
  })

  it('filterWithNoMatchSaysSo', async () => {
    stubViewport(true)
    renderAt('/chat', backend({ chats: [conversation({ id: 'd2' })] }))
    const filters = await screen.findByRole('group', { name: '筛选聊天' })
    fireEvent.click(within(filters).getByRole('button', { name: '未读' }))
    expect(screen.getByText('没有符合的聊天')).toBeInTheDocument()
    expect(screen.queryByText('还没有聊天。点「新聊天」找同事聊天。')).not.toBeInTheDocument()
  })

  // 2026-12 改版草图：「新聊天」是顶部栏右边的笔，不再浮在右下角
  it('thePenInTheTopBarOpensNewChat', async () => {
    stubViewport(true)
    renderAt('/chat', backend({ chats: threeChats }))
    await screen.findByRole('group', { name: '筛选聊天' })
    const buttons = screen.getAllByRole('button', { name: '新聊天' })
    expect(buttons).toHaveLength(1)
    expect(buttons[0].closest('.m-top')).not.toBeNull()
    fireEvent.click(buttons[0])
    expect(screen.getByLabelText('搜索同事（名字或邮箱）')).toBeInTheDocument()
  })

  it('noChatsShowsEmptyStateWhoseButtonOpensNewChat', async () => {
    stubViewport(true)
    renderAt('/chat', backend())
    expect(await screen.findByText('还没有聊天，找同事说句话吧。')).toBeInTheDocument()
    // 没有聊天时没有筛选，页面中间有一个「新聊天」（顶部栏的笔也还在）
    expect(screen.queryByRole('group', { name: '筛选聊天' })).not.toBeInTheDocument()
    const buttons = screen.getAllByRole('button', { name: '新聊天' }).filter((b) => !b.closest('.m-top'))
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    expect(screen.getByLabelText('搜索同事（名字或邮箱）')).toBeInTheDocument()
  })

  it('chatRowsShowTheLastMessageTime', async () => {
    stubViewport(true)
    renderAt('/chat', backend({ chats: [conversation({ id: 'd1', unreadCount: 1, lastMessageAt: '2020-01-02T12:00:00Z' })] }))
    const time = await screen.findByText('2020/1/2')
    expect(time).toHaveClass('convo-time')
    expect(time.closest('a')).toHaveClass('is-unread')
  })
})

describe('teams tab', () => {
  const random = conversation({ id: 'c2', teamId: 't1', type: 'channel', name: 'Random', pinned: true })
  const sales = team({ id: 't2', name: 'Sales' })
  const salesGeneral = conversation({ id: 'c9', teamId: 't2', type: 'channel', name: 'Leads', isDefault: true })
  const channelLinks = () =>
    screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('/t/'))
      .map((a) => a.textContent)

  it('teamsTabListsTeamsAndChannels', async () => {
    stubViewport(true)
    renderAt('/teams', backend({ channels: { t1: [general, random] } }))
    // 只有一个团队：选中它，卡片里是它的频道
    expect(await screen.findByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
    await waitFor(() => expect(channelLinks()).toEqual(['Random', 'General']))
  })

  it('teamsSwitchByTappingAvatars', async () => {
    stubViewport(true)
    renderAt('/teams', backend({ teams: [team(), sales], channels: { t1: [general], t2: [{ ...salesGeneral, unreadCount: 1 }] } }))
    // 两个团队：一开始是第一个，有未读的那个头像上有数字
    expect(await screen.findByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
    await waitFor(() => expect(channelLinks()).toEqual(['General']))
    const salesPick = screen.getByRole('button', { name: /^Sales/, pressed: false })
    await waitFor(() => expect(within(salesPick).getByTestId('rail-badge')).toHaveTextContent('1'))
    fireEvent.click(salesPick)
    expect(screen.getByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
    await waitFor(() => expect(channelLinks()).toEqual([expect.stringMatching(/^Leads/)]))
    expect(localStorage.getItem('chat:teams:current')).toBe('t2')
  })

  it('teamActionsSheet', async () => {
    stubViewport(true)
    renderAt('/teams', backend())
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    const sheet = await screen.findByRole('dialog', { name: '「IT」的更多操作' })
    expect(sheet.querySelector('.sheet-handle')).toHaveAttribute('aria-hidden', 'true')
    expect(within(sheet).getByRole('link', { name: '成员' })).toHaveAttribute('href', '/t/t1/members')
    expect(within(sheet).queryByRole('button', { name: '浏览频道' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: '新建频道' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('link', { name: '管理团队' })).not.toBeInTheDocument()
  })

  it('teamActionsSheetForTeamLeadsAndAdmins', async () => {
    stubViewport(true)
    renderAt('/teams', backend({ me: me({ role: 'superadmin' }), teams: [team({ role: 'admin' })] }))
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    const sheet = await screen.findByRole('dialog', { name: '「IT」的更多操作' })
    expect(within(sheet).getByRole('button', { name: '新建频道' })).toBeInTheDocument()
    expect(within(sheet).getByRole('link', { name: '管理团队' })).toHaveAttribute('href', '/t/t1/manage')
    // 管理员只有「管理团队」一项，没有一样的「成员」
    expect(within(sheet).queryByRole('link', { name: '成员' })).not.toBeInTheDocument()
  })

  it('employeeWithoutTeamsHasNoTeamsTab', async () => {
    stubViewport(true)
    const { router } = renderAt('/teams', backend({ teams: [] }))
    // 员工不在任何团队里：底部没有「团队」，直接打开 /teams 回到聊天
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    const nav = await screen.findByRole('navigation', { name: '主导航' })
    expect(within(nav).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/chat', '/calendar', '/activity', '/more'])
  })

  it('teamsTabWithoutTeamsForAdminOffersCreate', async () => {
    stubViewport(true)
    renderAt('/teams', backend({ me: me({ role: 'superadmin' }), teams: [] }))
    expect(await screen.findByText(/你还不在任何团队里/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /创建团队/ })).toBeInTheDocument()
  })

  it('adminCreatesATeamFromTheBottomOfThePhoneTeamsPage', async () => {
    stubViewport(true)
    const { router } = renderAt('/teams', backend({ me: me({ role: 'superadmin' }) }))
    fireEvent.click(await screen.findByRole('button', { name: /创建团队/ }))
    fireEvent.change(await screen.findByLabelText('团队名'), { target: { value: 'Ops' } })
    fireEvent.submit(screen.getByLabelText('团队名').closest('form')!)
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t9/manage'))
  })

  it('employeesGetNoCreateTeamOnThePhone', async () => {
    stubViewport(true)
    renderAt('/teams', backend())
    await screen.findByRole('button', { name: /^IT/ })
    expect(screen.queryByRole('button', { name: /创建团队/ })).not.toBeInTheDocument()
  })

  it('currentTeamSurvivesBrokenStorage', async () => {
    stubViewport(true)
    // 只让「上次看的团队」那一项读写出错（别的设置有自己的处理，这里只测团队页）
    const realGet = Storage.prototype.getItem
    const realSet = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key === 'chat:teams:current') throw new Error('blocked')
      return realGet.call(this, key)
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === 'chat:teams:current') throw new Error('blocked')
      realSet.call(this, key, value)
    })
    renderAt('/teams', backend({ teams: [team(), sales], channels: { t1: [general], t2: [salesGeneral] } }))
    fireEvent.click(await screen.findByRole('button', { name: /^Sales/, pressed: false }))
    expect(screen.getByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
  })

  it('channelBackGoesToTeamsShowingThatTeam', async () => {
    stubViewport(true)
    localStorage.setItem('chat:teams:current', 't2')
    const { router } = renderAt('/t/t1/c/c1', backend({ teams: [team(), sales], channels: { t1: [general], t2: [salesGeneral] } }))
    fireEvent.click(await screen.findByRole('link', { name: '返回' }))
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/teams?open=t1'))
    expect(await screen.findByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Sales/, pressed: false })).toBeInTheDocument()
  })

  it('topicBackGoesToTheTeamPickedAfterComingBackFromAnotherTeam', async () => {
    stubViewport(true)
    const leadsTopic = conversation({ id: 'tp9', teamId: 't2', type: 'channel', name: 'Pricing', parentId: 'c9', parentName: 'Leads' })
    const { router } = renderAt(
      '/t/t1/c/c1',
      backend({ teams: [team(), sales], channels: { t1: [general], t2: [salesGeneral, leadsTopic] } }),
    )
    // 从 IT 的频道返回，地址里是 IT；再点 Sales，打开它的话题
    fireEvent.click(await screen.findByRole('link', { name: '返回' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Sales/, pressed: false }))
    fireEvent.click(await screen.findByRole('link', { name: /Pricing/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t2/c/tp9'))
    // 页面上的返回
    fireEvent.click(await screen.findByRole('link', { name: '返回' }))
    expect(await screen.findByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
    // 手机的返回手势（浏览器历史后退）
    fireEvent.click(await screen.findByRole('link', { name: /Pricing/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t2/c/tp9'))
    await act(() => router.navigate(-1))
    expect(await screen.findByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
  })

  it('teamHomeOnMobileGoesToTeams', async () => {
    stubViewport(true)
    const { router } = renderAt('/t/t1', backend())
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/teams?open=t1'))
  })

  it('teamsOnDesktopStaysWithAHintNextToTheSidebar', async () => {
    stubViewport(false)
    const { router } = renderAt('/teams', backend())
    expect(await screen.findByText('在左边选一个频道')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/teams')
  })

  it('pickTeamRules', () => {
    const t1 = team()
    const t2 = sales
    expect(pickTeam([t1, t2], null)).toBe('t1')
    expect(pickTeam([t1, t2], 't2')).toBe('t2')
    expect(pickTeam([t1, t2], 'gone')).toBe('t1')
    expect(pickTeam([t1, t2], 't2', 't1')).toBe('t1')
    expect(pickTeam([t1, t2], 't2', 'gone')).toBe('t2')
    expect(pickTeam([], 't2')).toBeUndefined()
  })
})

describe('more tab', () => {
  it('moreTabGroupsForAdmins', async () => {
    stubViewport(true)
    renderAt('/more', backend({ me: me({ role: 'superadmin', department: { id: 'd1', nameZh: '市场部', nameEn: 'Marketing' } }) }))
    const card = await screen.findByRole('link', { name: /Ana/ })
    expect(card).toHaveAttribute('href', '/settings/profile')
    expect(card).toHaveTextContent('市场部')
    expect(screen.getByRole('heading', { name: '设置' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '通知' })).toHaveAttribute('href', '/settings/notifications')
    // 免打扰在通知页里，不再单独一行
    expect(screen.queryByRole('link', { name: '免打扰' })).not.toBeInTheDocument()
    // 关于一行右边直接写着版本
    const about = screen.getByRole('link', { name: /关于/ })
    expect(about).toHaveAttribute('href', '/settings/about')
    expect(about).toHaveTextContent(`版本 ${appVersion.commit}`)
    // 深浅色、语言在「外观」里设，「更多」里不再重复一行
    expect(screen.queryByRole('button', { name: /深浅色/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /语言/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /已读回执/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '管理' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '管理后台' })).toHaveAttribute('href', '/admin')
    expect(screen.getByRole('button', { name: '退出登录' })).toBeInTheDocument()
    // 列表里没有「搜索」一行（只剩顶部栏的搜索按钮）；没有安装包也不在 App 里时没有「App」这一组
    expect(screen.getAllByRole('link', { name: '搜索' })).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'App' })).not.toBeInTheDocument()
  })

  it('moreTabFallsBackToEmailAndHidesAdminForEmployees', async () => {
    stubViewport(true)
    renderAt('/more', backend())
    const card = await screen.findByRole('link', { name: /Ana/ })
    expect(card).toHaveTextContent('ana@kunzz.example')
    expect(screen.queryByRole('heading', { name: '管理' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '管理后台' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '公司' })).not.toBeInTheDocument()
  })

  it('moreTabHasOneAdminRowForAdminsAndSuperAdmins', async () => {
    // 「公司」放进了管理后台（最后一个分页「所有公司」），「更多」里只有一行「管理后台」
    stubViewport(true)
    renderAt('/more', backend({ me: me({ role: 'superadmin', platformAdmin: true }) }))
    expect(await screen.findByRole('link', { name: '管理后台' })).toHaveAttribute('href', '/admin')
    expect(screen.queryByRole('link', { name: '公司' })).not.toBeInTheDocument()
  })

  it('moreTabShowsAdminToASuperAdminWhoIsNotACompanyAdmin', async () => {
    stubViewport(true)
    renderAt('/more', backend({ me: me({ role: 'employee', platformAdmin: true }) }))
    expect(await screen.findByRole('link', { name: '管理后台' })).toHaveAttribute('href', '/admin')
  })

  it('moreTabSignOutGoesToLogin', async () => {
    stubViewport(true)
    const { router } = renderAt('/more', backend())
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('searchIsASubPageWithoutTabBar', async () => {
    stubViewport(true)
    renderAt('/search', backend())
    expect(await screen.findByRole('link', { name: '返回' })).toHaveAttribute('href', '/chat')
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
  })

  it('subPageBackGoesToHistoryWhenThereIsOne', async () => {
    stubViewport(true)
    const { router } = renderAt('/teams', backend())
    fireEvent.click(await screen.findByRole('link', { name: '搜索' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
    fireEvent.click(await screen.findByRole('link', { name: '返回' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/teams'))
  })

  it('subPageShowsBack', async () => {
    stubViewport(true)
    renderAt('/t/t1/members', backend())
    expect(await screen.findByRole('link', { name: '返回' })).toHaveAttribute('href', '/teams')
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
  })

  it('manageTeamIsASubPageWithTitleAndBack', async () => {
    stubViewport(true)
    renderAt('/t/t1/manage', backend({ me: me({ role: 'superadmin' }) }))
    expect(await screen.findByRole('link', { name: '返回' })).toHaveAttribute('href', '/teams')
    expect(document.querySelector('.m-top-title')).toHaveTextContent('管理团队')
    expect(await screen.findByRole('heading', { name: 'IT', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
  })

  it('moreOnDesktopGoesToChats', async () => {
    stubViewport(false)
    const { router } = renderAt('/more', backend())
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })
})

describe('status bar colour', () => {
  it('themeColorFollowsTheTheme', async () => {
    const { applyTheme } = await import('../../lib/theme')
    // iPhone Safari 要换新的 <meta> 才重画状态栏，所以每次重新找
    const current = () => document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    current().forEach((m) => m.remove())
    const meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
    applyTheme('light')
    expect([...current()].map((m) => m.content)).toEqual(['#f4f5fa'])
    applyTheme('dark')
    expect([...current()].map((m) => m.content)).toEqual(['#0c1628'])
    current().forEach((m) => m.remove())
  })
})

describe('safe areas only in the mobile shell', () => {
  const viewportMeta = () => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'viewport'
      meta.content = 'width=device-width, initial-scale=1.0'
      document.head.append(meta)
    }
    return meta
  }

  it('viewportFitCoverOnlyWithMobileShell', async () => {
    const meta = viewportMeta()
    const media = stubViewport(true)
    renderAt('/chat', backend())
    await tabBar()
    expect(meta.content).toContain('viewport-fit=cover')
    act(() => media.setMobile(false))
    expect(await screen.findByRole('navigation', { name: '聊天和团队' })).toBeInTheDocument()
    expect(meta.content).not.toContain('viewport-fit=cover')
    expect(meta.content).toContain('width=device-width')
  })
})
