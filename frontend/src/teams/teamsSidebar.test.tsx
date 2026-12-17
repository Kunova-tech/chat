import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Me, Team } from '../api/types'
import i18n from '../i18n'
import { keyboardDrag } from '../test/keyboardDrag'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 电脑「团队」应用：左边栏是我所有的团队（点开是频道），⋯ 菜单，管理员的「创建团队」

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

const channel = (patch: Partial<Conversation>): Conversation => ({
  id: 'x',
  teamId: 't1',
  type: 'channel',
  name: 'General',
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['u1'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...patch,
})

const it1: Team = { id: 't1', name: 'IT', role: 'member', memberCount: 2 }
const sales: Team = { id: 't2', name: 'Sales', role: 'member', memberCount: 3 }
const channels: Record<string, Conversation[]> = {
  t1: [channel({ id: 'c1', name: 'General', isDefault: true })],
  t2: [channel({ id: 'c9', teamId: 't2', name: 'Leads', isDefault: true, unreadCount: 2 })],
}

function backend(opts: { who?: Me; teams?: Team[]; onCreate?: () => Team } = {}) {
  const teams = opts.teams ?? [it1, sales]
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me') return { status: 200, body: opts.who ?? me() }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams' && method === 'POST') return { status: 201, body: opts.onCreate?.() }
    if (url === '/api/teams/order' && method === 'PUT') return { status: 204 }
    if (url === '/api/teams') return { status: 200, body: teams }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    const conv = /^\/api\/teams\/([^/]+)\/conversations/.exec(url)
    if (conv) return { status: 200, body: channels[conv[1]] ?? [] }
    if (/^\/api\/teams\/[^/]+\/members/.test(url)) return { status: 200, body: [] }
    if (url.includes('/messages') && method === 'GET') return { status: 200, body: { messages: [], hasMore: false, syncSeq: 1 } }
    return { status: 404, body: { code: 'unknown' } }
  }
}

beforeEach(async () => {
  stubViewport(false)
  await i18n.changeLanguage('zh')
  localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe('desktop teams app', () => {
  it('listsEveryTeamAndSwitchesOnClick', async () => {
    renderAt('/teams', backend())
    // 头像一列是我所有的团队；一开始是第一个（IT），卡片里是它的频道
    expect(await screen.findByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /General/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'IT' })).toHaveTextContent('2 人 · 1 个频道')
    fireEvent.click(screen.getByRole('button', { name: /^Sales/, pressed: false }))
    expect(await screen.findByRole('link', { name: /Leads/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /General/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
    expect(localStorage.getItem('chat:teams:current')).toBe('t2')
  })

  it('remembersTheLastTeam', async () => {
    localStorage.setItem('chat:teams:current', 't2')
    renderAt('/teams', backend())
    expect(await screen.findByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Leads/ })).toBeInTheDocument()
  })

  it('unreadTeamsShowTheirCountOnTheAvatar', async () => {
    renderAt('/teams', backend())
    const sales = await screen.findByRole('button', { name: /^Sales/ })
    await waitFor(() => expect(within(sales).getByTestId('rail-badge')).toHaveTextContent('2'))
    expect(sales).toHaveAccessibleName(/未读/)
  })

  it('teamsCanBeDraggedIntoMyOwnOrder', async () => {
    const { fetchMock } = renderAt('/teams', backend())
    await screen.findByRole('button', { name: /^Sales/ })
    const order = () => Array.from(document.querySelectorAll('.team-pick')).map((s) => s.getAttribute('title'))
    expect(order()).toEqual(['IT', 'Sales'])
    const calls = () => fetchMock.mock.calls.filter(([url]) => String(url) === '/api/teams/order').map(([, init]) => init as RequestInit)
    // 键盘：空格拿起 Sales、往上、空格放下；拖完卡片还是原来的团队
    await keyboardDrag(
      screen.getByRole('button', { name: /^Sales/ }),
      'ArrowUp',
      async () => {
        await waitFor(() => expect(order()).toEqual(['Sales', 'IT']))
        await waitFor(() => expect(calls()).toHaveLength(1))
      },
      '.team-pick',
    )
    expect(JSON.parse(calls()[0].body as string)).toEqual({ ids: ['t2', 't1'] })
    expect(screen.getByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
  })

  it('theTeamInTheAddressIsShownFirst', async () => {
    localStorage.setItem('chat:teams:current', 't2')
    renderAt('/t/t1/c/c1', backend())
    expect(await screen.findByRole('button', { name: /^IT/, pressed: true })).toBeInTheDocument()
    // 之后照样能点别的团队看
    fireEvent.click(screen.getByRole('button', { name: /^Sales/ }))
    expect(screen.getByRole('button', { name: /^Sales/, pressed: true })).toBeInTheDocument()
  })

  it('findChannelSearchesEveryTeam', async () => {
    renderAt('/teams', backend())
    fireEvent.change(await screen.findByRole('searchbox', { name: '找频道' }), { target: { value: 'lea' } })
    const match = await screen.findByRole('link', { name: /Leads/ })
    expect(match).toHaveAttribute('href', '/t/t2/c/c9')
    expect(match).toHaveTextContent('Sales')
  })

  it('employeeMenuHasMembersOnly', async () => {
    const { router } = renderAt('/teams', backend({ teams: [it1] }))
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    const menu = await screen.findByRole('menu', { name: '「IT」的更多操作' })
    expect(within(menu).queryByRole('menuitem', { name: '浏览频道' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '新建频道' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '管理团队' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: '添加成员' })).not.toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '成员' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/members'))
  })

  it('adminSeesCreateChannelAndManageTeam', async () => {
    const { router } = renderAt('/teams', backend({ who: me({ role: 'superadmin' }), teams: [{ ...it1, role: 'admin' }] }))
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: '新建频道' })).toBeInTheDocument()
    // 管理员只有「管理团队」，没有去同一页的「成员」；「管理团队」排第一
    expect(within(menu).queryByRole('menuitem', { name: '成员' })).not.toBeInTheDocument()
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveAccessibleName('管理团队')
    fireEvent.click(within(menu).getByRole('menuitem', { name: '管理团队' }))
    // 电脑上「管理团队」就是管理后台的「团队」页，选中这个团队
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/admin?tab=teams&team=t1'))
  })

  it('adminAddsMembersStraightFromTheTeamMenu', async () => {
    const { router } = renderAt('/teams', backend({ who: me({ role: 'superadmin' }), teams: [{ ...it1, role: 'admin' }] }))
    fireEvent.click(await screen.findByRole('button', { name: '「IT」的更多操作' }))
    const menu = await screen.findByRole('menu')
    // 「管理团队」第一，「添加成员」紧跟着
    expect(within(menu).getAllByRole('menuitem')[1]).toHaveAccessibleName('添加成员')
    fireEvent.click(within(menu).getByRole('menuitem', { name: '添加成员' }))
    // 不用进管理团队页，选人的弹窗直接打开
    const dialog = (await screen.findByText('添加成员到「IT」')).closest('dialog')!
    expect(within(dialog).getByText('从公司同事里选，他们会进这个团队和「综合」频道。')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/teams')
  })

  it('createTeamButtonIsNotShownToEmployees', async () => {
    renderAt('/teams', backend({ teams: [it1] }))
    await screen.findByRole('button', { name: /^IT/ })
    expect(screen.queryByRole('button', { name: /创建团队/ })).not.toBeInTheDocument()
  })

  it('adminCreatesATeamAndLandsInIt', async () => {
    const created: Team = { id: 't3', name: 'Ops', role: 'admin', memberCount: 1 }
    const { router, fetchMock } = renderAt(
      '/teams',
      backend({ who: me({ role: 'superadmin' }), teams: [it1], onCreate: () => created }),
    )
    fireEvent.click(await screen.findByRole('button', { name: /创建团队/ }))
    fireEvent.change(await screen.findByLabelText('团队名'), { target: { value: 'Ops' } })
    fireEvent.submit(screen.getByLabelText('团队名').closest('form')!)
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/teams' && init?.method === 'POST')).toBe(true),
    )
    // 管理员建了团队不会自动进去：直接去它的管理页加人，不去 /t/t3（那里会把非成员送回聊天）
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t3/manage'))
  })

  it('adminInNoTeamSeesAnExplanationAndCreate', async () => {
    renderAt('/teams', backend({ who: me({ role: 'superadmin' }), teams: [] }))
    expect(await screen.findByText(/你还不在任何团队里/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /创建团队/ })).toBeInTheDocument()
  })

  it('employeeInNoTeamHasNoTeamsAppAndIsSentToChat', async () => {
    const { router } = renderAt('/teams', backend({ teams: [] }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    expect(within(rail).queryByRole('link', { name: '团队' })).not.toBeInTheDocument()
  })

  it('adminInNoTeamStillHasTheTeamsApp', async () => {
    renderAt('/chat', backend({ who: me({ role: 'superadmin' }), teams: [] }))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    expect(await within(rail).findByRole('link', { name: '团队' })).toBeInTheDocument()
  })

  it('teamsPageDoesNotRedirectOnDesktop', async () => {
    const { router } = renderAt('/teams', backend())
    expect(await screen.findByText('在左边选一个频道')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/teams')
  })
})
