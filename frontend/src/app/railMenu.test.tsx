import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 电脑版竖栏最下面是退出登录和自己的头像，点头像进设置；设置左栏只是目录，不再放第二个退出登录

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

function backend(who: Me = me()) {
  return (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/me' && method === 'PATCH') return { status: 200, body: { ...who, ...JSON.parse(String(init?.body)) } }
    if (url === '/api/me') return { status: 200, body: who }
    if (url === '/api/auth/csrf' || url === '/api/auth/logout') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/me/presence' && method === 'PUT') return { status: 200, body: JSON.parse(String(init?.body)) }
    if (url === '/api/me/presence') return { status: 200, body: { status: 'auto' } }
    return { status: 404, body: { code: 'unknown' } }
  }
}

beforeEach(async () => {
  stubViewport(false)
  await i18n.changeLanguage('zh')
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const patchedMe = (fetchMock: { mock: { calls: unknown[][] } }, body: string) =>
  fetchMock.mock.calls.some(([url, init]) => url === '/api/me' && (init as RequestInit)?.method === 'PATCH' && (init as RequestInit).body === body)

describe('rail avatar', () => {
  // 2026-12 改版：竖栏最下面是「设置」，头像在顶栏右上角；设置左栏是目录，退出登录在左栏最下面
  // 和改版前一样：竖栏最下面是退出登录和自己的头像，点头像进设置；顶栏右边没有头像、铃铛
  it('avatarAtTheBottomOfTheRailOpensSettings', async () => {
    const { router } = renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    const avatar = await within(rail).findByRole('link', { name: '设置' })
    expect(avatar).toHaveClass('rail-me')
    expect(screen.queryByRole('link', { name: '我的资料和设置' })).not.toBeInTheDocument()
    fireEvent.click(avatar)
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'))
    expect(await within(rail).findByRole('link', { name: '设置' })).toHaveAttribute('aria-current', 'page')
    // 个人资料、通知、外观、关于在同一页（2×2），没有中间一栏目录
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeInTheDocument()
    expect([...document.querySelectorAll('.settings-tile > h2')].map((h) => h.textContent)).toEqual(['个人资料', '通知', '外观', '关于'])
    expect(screen.queryByRole('navigation', { name: '设置分类' })).not.toBeInTheDocument()
  })

  it('signOutSitsAboveTheAvatarOnTheRail', async () => {
    const { fetchMock, router } = renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    fireEvent.click(await within(rail).findByRole('button', { name: '退出登录' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/auth/logout' && init?.method === 'POST')).toBe(true))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('themeAndLanguageAreInAppearanceAndSaveToTheAccount', async () => {
    const { fetchMock } = renderAt('/settings/appearance', backend())
    fireEvent.click(await screen.findByRole('radio', { name: '夜间' }))
    await waitFor(() => expect(patchedMe(fetchMock, '{"theme":"dark"}')).toBe(true))
    expect(document.documentElement.dataset.theme).toBe('dark')
    fireEvent.click(screen.getByRole('radio', { name: '跟随系统' }))
    await waitFor(() => expect(patchedMe(fetchMock, '{"theme":"system"}')).toBe(true))
    fireEvent.click(screen.getByRole('radio', { name: 'English' }))
    await waitFor(() => expect(i18n.language).toBe('en'))
    await waitFor(() => expect(patchedMe(fetchMock, '{"locale":"en"}')).toBe(true))
  })

  it('onlyOneSignOutButtonInSettings', async () => {
    renderAt('/settings/profile', backend())
    await screen.findByRole('heading', { name: '设置', level: 1 })
    // 设置页里没有，只有竖栏上那一个
    expect(screen.getAllByRole('button', { name: '退出登录' })).toHaveLength(1)
  })

  // 动态后面是「文件」；管理员最后多一个「管理」（改版前就在竖栏上）
  it('railOrderIsChatsTeamsCalendarActivityFilesThenAdminForAdmins', async () => {
    renderAt('/chat', backend(me({ role: 'superadmin' })))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '团队' })
    const names = within(rail)
      .getAllByRole('listitem')
      .map((li) => li.querySelector('a')?.getAttribute('data-tip'))
    expect(names).toEqual(['聊天', '团队', '日历', '动态', '文件', '管理'])
    expect(within(rail).getByRole('link', { name: '管理' })).toHaveAttribute('href', '/admin')
  })

  it('noAdminOnTheRailForEmployees', async () => {
    renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '设置' })
    expect(within(rail).queryByRole('link', { name: '管理' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '管理后台' })).not.toBeInTheDocument()
    expect(within(rail).queryByRole('link', { name: '公司' })).not.toBeInTheDocument()
  })

  it('companiesLiveInsideAdminForSuperAdmins', async () => {
    // 「公司」不再单独占竖栏一格：在「管理」里，是最后一个分页「所有公司」
    const { router } = renderAt('/chat', backend(me({ role: 'superadmin', platformAdmin: true })))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '管理' })
    expect(within(rail).queryByRole('link', { name: '公司' })).not.toBeInTheDocument()
    // 旧地址 /platform 跳进管理后台的「所有公司」
    await router.navigate('/platform')
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/admin?tab=companies'))
  })

  it('a super admin who is not a company admin still gets into admin, companies and updates only', async () => {
    const { router } = renderAt('/chat', backend(me({ role: 'employee', platformAdmin: true })))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    fireEvent.click(await within(rail).findByRole('link', { name: '管理' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    const tabs = await screen.findByRole('tablist', { name: '管理后台的分页' })
    expect(within(tabs).getAllByRole('tab').map((x) => x.textContent)).toEqual(['所有公司', '更新内容'])
  })

  it('companyAdminsHaveNoCompaniesPage', async () => {
    const { router } = renderAt('/platform', backend(me({ role: 'superadmin' })))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '管理' })
    expect(within(rail).queryByRole('link', { name: '公司' })).not.toBeInTheDocument()
  })

  it('oldAddressesLandInSettings', async () => {
    const { router } = renderAt('/profile', backend())
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/profile'))
    await router.navigate('/about')
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/about'))
    await router.navigate('/settings/quiet')
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/notifications'))
    // 电脑上 /settings 就是设置页本身（四块在一页）
    await router.navigate('/settings')
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
  })
})

describe('rail collapse', () => {
  // 左上角的按钮收起 / 展开最左边的竖栏（和 Teams 一样），聊天列表留着；记在本机
  it('collapsesTheRailButKeepsTheChatList', async () => {
    renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    expect(within(rail).getByRole('link', { name: '聊天' }).textContent).toBe('')
    fireEvent.click(within(rail).getByRole('button', { name: '收起侧栏' }))
    expect(within(rail).queryByRole('link', { name: '聊天' })).not.toBeInTheDocument()
    expect(within(rail).queryByRole('link', { name: '设置' })).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: '聊天' })).toBeInTheDocument()
    expect(localStorage.getItem('chat.railCollapsed')).toBe('1')
    fireEvent.click(within(rail).getByRole('button', { name: '展开侧栏' }))
    expect(within(rail).getByRole('link', { name: '聊天' })).toBeInTheDocument()
    expect(localStorage.getItem('chat.railCollapsed')).toBe('0')
  })
})

describe('rail status', () => {
  // 像 Teams：头像右下角的状态是单独的按钮，点了选状态；头像本身照旧进设置
  it('theMarkOnTheAvatarSetsMyStatus', async () => {
    const { fetchMock, router } = renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    const mark = await within(rail).findByRole('button', { name: '设置状态：在线' })
    fireEvent.click(mark)
    const menu = await screen.findByRole('menu', { name: '设置状态' })
    expect(within(menu).getAllByRole('menuitemradio').map((x) => x.textContent)).toEqual([
      '在线',
      '忙碌',
      '请勿打扰',
      '马上回来',
      '显示为离开',
      '显示为离线',
    ])
    expect(within(menu).getByRole('menuitemradio', { name: '在线' })).toHaveAttribute('aria-checked', 'true')
    // 鼠标停上去说清楚：「已读」和「正在输入」也一起藏
    expect(within(menu).getByRole('menuitemradio', { name: '显示为离线' })).toHaveAccessibleDescription(/看不到你读了消息.*你也看不到别人读没读/)
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: '请勿打扰' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === '/api/me/presence' && init?.method === 'PUT' && init.body === JSON.stringify({ status: 'dnd' }),
        ),
      ).toBe(true),
    )
    expect(await within(rail).findByRole('button', { name: '设置状态：请勿打扰' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/chat')
  })
})
