import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminTeam } from '../api/teams'
import type { Me, Member, Team } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'boss@kunzz.example',
  displayName: 'Boss',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  role: 'superadmin',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

const it1: AdminTeam = { id: 't1', name: 'IT', memberCount: 2, leaders: [{ id: 'u2', displayName: '王芳' }] }

const member = (userId: string, displayName: string, role: Member['role'] = 'member'): Member => ({
  userId,
  displayName,
  email: `${userId}@kunzz.example`,
  role,
  joinedAt: '2026-12-01T00:00:00Z',
  avatarUrl: null,
})

/** mine：我（管理员）自己所在的团队；默认一个都不在 */
function backend(who: Me = me(), mine: Team[] = []) {
  let teams = [it1]
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const u = new URL(url, 'http://x')
    if (url === '/api/me') return { status: 200, body: who }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/teams' && method === 'GET') return { status: 200, body: mine }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/admin/teams') return { status: 200, body: teams }
    // 看板的数字：管理员（u1）不在 IT 里，频道列表和最近的文件是 null
    if (/^\/api\/admin\/teams\/t\d\/stats$/.test(u.pathname)) {
      return { status: 200, body: { days: [0, 1, 0, 2, 0, 3, 4], channels: 3, activeChannels: 2, channelList: null } }
    }
    if (/^\/api\/admin\/teams\/t\d\/files$/.test(u.pathname)) {
      const kinds = { video: 0, image: 0, document: 2048, other: 0 }
      return { status: 200, body: { files: 5, used: 2048, quota: 10 * 1024 ** 3, custom: false, kinds, recent: null } }
    }
    if (url === '/api/teams' && method === 'POST') {
      const name = JSON.parse(init!.body as string).name
      if (name.toLowerCase() === 'it') return { status: 409, body: { code: 'team_name_taken' } }
      teams = [...teams, { id: 't2', name, memberCount: 0, leaders: [] }]
      return { status: 201, body: { id: 't2', name, role: null, memberCount: 0 } }
    }
    if (url === '/api/teams/t1' && method === 'PATCH' && JSON.parse(init!.body as string).name === 'Taken') {
      return { status: 409, body: { code: 'team_name_taken' } }
    }
    if (url === '/api/teams/t1' && method === 'PATCH') return { status: 200, body: { id: 't1', name: 'IT 部', role: null, memberCount: 2 } }
    if (url === '/api/teams/t1' && method === 'DELETE') {
      teams = []
      return { status: 204 }
    }
    if (url === '/api/teams/t1/members' && method === 'GET') {
      return { status: 200, body: [member('u2', '王芳', 'admin'), member('u3', '李娜')] }
    }
    if (url === '/api/teams/t1/members' && method === 'POST') return { status: 200, body: [] }
    if (url.startsWith('/api/teams/t1/members/') && method === 'DELETE') return { status: 204 }
    if (url.startsWith('/api/teams/t1/members/') && method === 'PATCH') return { status: 200, body: member('u3', '李娜', 'admin') }
    if (u.pathname === '/api/users') {
      return { status: 200, body: [{ id: 'u4', displayName: '张伟', email: 'zhang@kunzz.example', avatarUrl: null, active: true }] }
    }
    return { status: 404, body: { code: 'unknown' } }
  }
}

const calls = (fetchMock: ReturnType<typeof renderAt>['fetchMock'], method: string, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url) === path && ((init as RequestInit | undefined)?.method ?? 'GET') === method)
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string)

const itMine: Team = { id: 't1', name: 'IT', role: 'member', memberCount: 2 }

describe('admin all-teams list', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('lists every team with member count, leaders and a manage link', async () => {
    // 手机上是团队表，「管理」进管理团队页
    stubViewport(true)
    renderAt('/admin?tab=teams', backend())

    expect(await screen.findByRole('tab', { name: '团队', selected: true })).toBeInTheDocument()
    const row = (await screen.findByText('IT')).closest('tr')!
    expect(within(row).getByText('2')).toBeInTheDocument()
    expect(within(row).getByText('王芳')).toBeInTheDocument()
    expect(within(row).getByRole('link', { name: '管理' })).toHaveAttribute('href', '/t/t1/manage')
    // 改名、删除、成员都搬到管理团队页了
    expect(within(row).queryByRole('button')).not.toBeInTheDocument()
  })

  it('creates a team and lands in its manage page', async () => {
    // 手机上是团队表，「管理」进管理团队页
    stubViewport(true)
    const { fetchMock, router } = renderAt('/admin?tab=teams', backend())

    fireEvent.click(await screen.findByRole('button', { name: '新建团队' }))
    fireEvent.change(await screen.findByLabelText('团队名'), { target: { value: '财务部' } })
    fireEvent.click(screen.getByRole('button', { name: '创建团队', hidden: true }))

    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/teams')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'POST', '/api/teams')[0])).toEqual({ name: '财务部' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t2/manage'))
    // 我的团队列表重新拉过：新团队（创建人是负责人）马上出现在左栏
    await waitFor(() => expect(calls(fetchMock, 'GET', '/api/teams').length).toBeGreaterThan(1))
  })

  it('desktop: I count as online in my own team even when the presence list came before my own connection', async () => {
    const base = backend(me(), [itMine])
    renderAt('/admin?tab=teams', (url, init) =>
      url === '/api/teams/t1/members' ? { status: 200, body: [member('u1', 'Boss'), member('u2', '王芳', 'admin')] } : base(url, init),
    )
    expect(await screen.findByText('1 人在线')).toBeInTheDocument()
  })

  it('desktop: a dashboard of the picked team; an admin outside the team sees only numbers', async () => {
    const { fetchMock } = renderAt('/admin?tab=teams', backend())

    // 上面一排团队小胶囊，第一个先选上；没有表格
    const tabs = await screen.findByRole('navigation', { name: '选团队' })
    expect(within(tabs).getByRole('button', { name: 'IT' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelector('table')).toBeNull()
    expect(await screen.findByRole('heading', { name: 'IT', level: 2 })).toBeInTheDocument()
    expect(screen.getByText(/2 位成员 · 负责人 王芳/)).toBeInTheDocument()
    // 四个数字：7 天一共 10 条消息、3 个频道（这周 2 个有人说话）、5 个文件
    const stats = screen.getByRole('region', { name: '概况' })
    expect(await within(stats).findByText('10')).toBeInTheDocument()
    expect(within(stats).getByText('这周 2 个有人说话')).toBeInTheDocument()
    expect(within(stats).getByText('5')).toBeInTheDocument()
    // 不在团队里：频道和文件的位置只有说明，能把自己加进去
    expect(screen.getAllByText('你不是这个团队的成员，频道和文件只有成员看得到。')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: '把我加进团队' }))
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/teams/t1/members')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'POST', '/api/teams/t1/members')[0]).userIds).toEqual(['u1'])
    // 成员头像墙：负责人带标签
    const wall = screen.getByRole('region', { name: '成员' })
    expect(await within(wall).findByText('李娜')).toBeInTheDocument()
    expect(within(wall).getByText('负责人')).toBeInTheDocument()
    // 「设置」里是原来的管理团队：改名、成员、删除
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    const dialog = (await screen.findByText('团队设置')).closest('dialog')!
    expect(within(dialog).getByRole('button', { name: '改团队名', hidden: true })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '删除团队', hidden: true })).toBeInTheDocument()
  })

  it('desktop: a new team is picked right away, staying on the admin page', async () => {
    const { fetchMock, router } = renderAt('/admin?tab=teams', backend())

    fireEvent.click(await screen.findByRole('button', { name: '新建团队' }))
    fireEvent.change(await screen.findByLabelText('团队名'), { target: { value: '财务部' } })
    fireEvent.click(screen.getByRole('button', { name: '创建团队', hidden: true }))

    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/teams')).toHaveLength(1))
    expect(await screen.findByRole('heading', { name: '财务部', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '财务部' })).toHaveAttribute('aria-pressed', 'true')
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('says so when a team with the same name exists, and stays in the dialog', async () => {
    const { router } = renderAt('/admin?tab=teams', backend())

    fireEvent.click(await screen.findByRole('button', { name: '新建团队' }))
    fireEvent.change(await screen.findByLabelText('团队名'), { target: { value: 'it' } })
    fireEvent.click(screen.getByRole('button', { name: '创建团队', hidden: true }))

    expect(await screen.findByText('已经有叫这个名字的团队了')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('normal employees cannot open it', async () => {
    const { router } = renderAt('/admin?tab=teams', backend(me({ role: 'employee' })))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(screen.queryByRole('tab', { name: '团队' })).not.toBeInTheDocument()
  })
})

describe('manage team page', () => {
  // 下面按手机宽度测；电脑上同一页，留在团队里打开，不跳管理后台（第一个测试）
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    stubViewport(true)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('on desktop stays on the team manage page, not the admin console', async () => {
    stubViewport(false)
    const { router } = renderAt('/t/t1/manage', backend())
    expect(await screen.findByRole('heading', { name: 'IT', level: 1 })).toBeInTheDocument()
    expect(document.querySelector('.manage-meta')).toHaveTextContent('2 位成员 · 1 位负责人')
    // 「管理团队」写在顶上那一条里，横幅里不再写一遍
    expect(document.querySelector('.convo-head')).toHaveTextContent('管理团队')
    expect(document.querySelector('.manage-meta')).not.toHaveTextContent('管理团队')
    expect(router.state.location.pathname).toBe('/t/t1/manage')
  })

  it('opens for a team the admin is not a member of', async () => {
    renderAt('/t/t1/manage', backend())

    expect(await screen.findByRole('heading', { name: 'IT', level: 1 })).toBeInTheDocument()
    // 手机上页头写的是人数（「管理团队」这几个字在返回那一行里）
    expect(document.querySelector('.manage-meta')).toHaveTextContent('2 位成员 · 1 位负责人')
    expect(await screen.findByText('李娜')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '回到管理后台' })).toHaveAttribute('href', '/admin?tab=teams')
    // 顶部团队名带铅笔，下面是成员和删除团队，没有分页、没有单独的团队名卡片。成员卡片上有「添加成员」
    expect(screen.getByRole('button', { name: '改团队名' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '成员' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '删除团队' })).toBeInTheDocument()
    expect(screen.queryByLabelText('团队名')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加成员' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('without a logo the tile shows the first letter and picks a picture straight away', async () => {
    renderAt('/t/t1/manage', backend())

    const tile = await screen.findByRole('button', { name: '更换团队图标' })
    expect(tile).toHaveTextContent('I')
    expect(tile.querySelector('img')).toBeNull()
    // 没有图标：不出菜单，直接选图片
    expect(tile).not.toHaveAttribute('aria-haspopup')
    expect(screen.getByLabelText('选团队图标的图片')).toHaveAttribute('type', 'file')
  })

  it('with a logo the tile shows it, and the menu removes it', async () => {
    const icon = '/api/teams/t1/icon/18f2a'
    const base = backend(me(), [{ ...itMine, iconUrl: icon }])
    const { fetchMock } = renderAt('/t/t1/manage', (url, init) => {
      const method = init?.method ?? 'GET'
      if (url === '/api/admin/teams') return { status: 200, body: [{ ...it1, iconUrl: icon }] }
      if (url === '/api/teams/t1/icon' && method === 'DELETE') return { status: 204 }
      return base(url, init)
    })

    const tile = await screen.findByRole('button', { name: '更换团队图标' })
    expect(tile.querySelector('img')).toHaveAttribute('src', icon)

    fireEvent.click(tile)
    const menu = await screen.findByRole('menu', { name: '更换团队图标' })
    expect(within(menu).getByRole('menuitem', { name: '更换图标' })).toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '移除图标' }))
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/teams/t1/icon')).toHaveLength(1))
  })

  it('an admin outside the team can add themself', async () => {
    const { fetchMock } = renderAt('/t/t1/manage', backend())

    fireEvent.click(await screen.findByRole('button', { name: '把我加进团队' }))
    await waitFor(() => expect(calls(fetchMock, 'POST', '/api/teams/t1/members')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'POST', '/api/teams/t1/members')[0])).toEqual({ userIds: ['u1'], role: 'member' })
  })

  it('no add-myself button when the admin is already in the team', async () => {
    const who = me()
    const base = backend(who)
    renderAt('/t/t1/manage', (url: string, init?: RequestInit) =>
      url === '/api/teams/t1/members' && (init?.method ?? 'GET') === 'GET'
        ? { status: 200, body: [member('u1', 'Boss', 'admin'), member('u3', '李娜')] }
        : base(url, init),
    )

    expect(await screen.findByText('李娜')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '把我加进团队' })).not.toBeInTheDocument()
  })

  it('links back to the team when the admin is a member', async () => {
    renderAt('/t/t1/manage', backend(me(), [itMine]))

    expect(await screen.findByRole('link', { name: '回到团队' })).toHaveAttribute('href', '/t/t1')
  })

  it('shows not found for a team that does not exist', async () => {
    renderAt('/t/zzz/manage', backend())

    expect(await screen.findByText('找不到这个团队')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('normal employees are sent away', async () => {
    const { router } = renderAt('/t/t1/manage', backend(me({ role: 'employee' })))

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    expect(screen.queryByRole('heading', { name: /管理团队/ })).not.toBeInTheDocument()
  })

  it('renames a team', async () => {
    const { fetchMock } = renderAt('/t/t1/manage?tab=settings', backend())

    // 铅笔 → 原地变输入框；Esc 不改
    fireEvent.click(await screen.findByRole('button', { name: '改团队名' }))
    fireEvent.change(screen.getByLabelText('团队名'), { target: { value: '随便' } })
    fireEvent.keyDown(screen.getByLabelText('团队名'), { key: 'Escape' })
    expect(screen.queryByLabelText('团队名')).not.toBeInTheDocument()
    expect(calls(fetchMock, 'PATCH', '/api/teams/t1')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '改团队名' }))
    const field = screen.getByLabelText('团队名')
    expect(field).toHaveValue('IT')
    fireEvent.change(field, { target: { value: 'IT 部' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(calls(fetchMock, 'PATCH', '/api/teams/t1')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'PATCH', '/api/teams/t1')[0])).toEqual({ name: 'IT 部' })
    expect(await screen.findByText('已保存')).toBeInTheDocument()
  })

  it('says so when the new name is taken by another team', async () => {
    renderAt('/t/t1/manage?tab=settings', backend())

    fireEvent.click(await screen.findByRole('button', { name: '改团队名' }))
    fireEvent.change(screen.getByLabelText('团队名'), { target: { value: 'Taken' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('已经有叫这个名字的团队了')).toBeInTheDocument()
  })

  it('deleting asks to type the team name first, then leaves the page', async () => {
    const { fetchMock, router } = renderAt('/t/t1/manage', backend())

    fireEvent.click(await screen.findByRole('button', { name: '删除团队' }))
    const dialog = (await screen.findByLabelText('输入团队名「IT」确认')).closest('dialog')!
    const confirm = within(dialog).getByRole('button', { name: '删除团队', hidden: true })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText('输入团队名「IT」确认'), { target: { value: 'it' } })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByLabelText('输入团队名「IT」确认'), { target: { value: 'IT' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)

    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/teams/t1')).toHaveLength(1))
    await waitFor(() => expect(router.state.location.pathname).toBe('/teams'))
  })

  it('a saved role shows even when the list cannot be loaded again', async () => {
    const base = backend()
    let saved = false
    renderAt('/t/t1/manage', (url, init) => {
      if (init?.method === 'PATCH') saved = true
      if (saved && url === '/api/teams/t1/members') return { status: 500, body: { code: 'unknown' } }
      return base(url, init)
    })
    const role = await screen.findByRole('button', { name: /修改 李娜 的角色/ })
    expect(role).toHaveTextContent('成员')
    fireEvent.click(role)
    fireEvent.click(screen.getByRole('option', { name: /^负责人/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /修改 李娜 的角色/ })).toHaveTextContent('负责人'))
  })

  it('add members says why the list is missing and can try again', async () => {
    stubViewport(false)
    const base = backend()
    let down = true
    renderAt('/admin?tab=teams', (url, init) =>
      down && url === '/api/teams/t1/members' ? { status: 500, body: { code: 'unknown' } } : base(url, init),
    )
    fireEvent.click(await screen.findByRole('button', { name: '加成员' }))
    const dialog = (await screen.findByText('从公司同事里选，他们会进这个团队和「综合」频道。')).closest('dialog')!
    expect(await within(dialog).findByRole('alert', { hidden: true })).toBeInTheDocument()
    // 看板也说一声，不写「0 人在线」
    expect(screen.queryByText(/人在线/)).toBeNull()
    down = false
    fireEvent.click(within(dialog).getByRole('button', { name: '重试', hidden: true }))
    expect(await within(dialog).findByText('张伟')).toBeInTheDocument()
    expect(within(dialog).queryByRole('alert', { hidden: true })).toBeNull()
  })

  it('a link to another team switches the dashboard already open', async () => {
    stubViewport(false)
    const base = backend()
    const two: AdminTeam[] = [it1, { id: 't2', name: 'Sales', memberCount: 0, leaders: [] }]
    const { router } = renderAt('/admin?tab=teams&team=t1', (url, init) =>
      url === '/api/admin/teams' ? { status: 200, body: two } : base(url, init),
    )
    expect(await screen.findByRole('heading', { name: 'IT', level: 2 })).toBeInTheDocument()
    await act(() => router.navigate('/admin?tab=teams&team=t2'))
    expect(await screen.findByRole('heading', { name: 'Sales', level: 2 })).toBeInTheDocument()
  })

  it('manages members: search, set leader, remove from the ⋯ menu', async () => {
    const { fetchMock } = renderAt('/t/t1/manage', backend())

    fireEvent.click(await screen.findByRole('button', { name: /修改 李娜 的角色/ }))
    fireEvent.click(screen.getByRole('option', { name: /^负责人/ }))
    await waitFor(() => expect(calls(fetchMock, 'PATCH', '/api/teams/t1/members/u3')).toHaveLength(1))
    expect(bodyOf(calls(fetchMock, 'PATCH', '/api/teams/t1/members/u3')[0])).toEqual({ role: 'admin' })

    // 搜索：只留名字或邮箱对得上的人
    const search = screen.getByRole('searchbox', { name: '搜索名字或邮箱' })
    fireEvent.change(search, { target: { value: '没有这个人' } })
    expect(screen.getByText('没有找到「没有这个人」')).toBeInTheDocument()
    fireEvent.change(search, { target: { value: '李' } })
    expect(screen.getByText('李娜')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '李娜 的更多操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '移出团队' }))
    fireEvent.click(await screen.findByRole('button', { name: '移出团队', hidden: true }))
    await waitFor(() => expect(calls(fetchMock, 'DELETE', '/api/teams/t1/members/u3')).toHaveLength(1))
  })
})
