import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 电脑版左边栏最下面的头像：点了直接进「设置」（个人资料｜通知｜关于），不弹菜单；管理后台在竖栏日历下面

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
  it('avatarGoesStraightToSettingsWithThreeTabs', async () => {
    const { router } = renderAt('/chat', backend())
    const avatar = await screen.findByRole('link', { name: '设置' })
    // 不再是弹菜单的按钮；左边栏下面没有单独的语言、深浅色按钮
    expect(screen.queryByRole('button', { name: '打开我的菜单' })).not.toBeInTheDocument()
    fireEvent.click(avatar)
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/profile'))
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((x) => x.textContent)).toEqual(['个人资料', '通知', '关于'])
    expect(screen.getByRole('tab', { name: '个人资料' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('link', { name: '设置' })).toHaveAttribute('aria-current', 'page')
  })

  it('themeAndLanguageAreInTheProfileTabAndSaveToTheAccount', async () => {
    const { fetchMock } = renderAt('/settings/profile', backend())
    fireEvent.click(await screen.findByRole('radio', { name: '深色' }))
    await waitFor(() => expect(patchedMe(fetchMock, '{"theme":"dark"}')).toBe(true))
    expect(document.documentElement.dataset.theme).toBe('dark')
    fireEvent.click(screen.getByRole('radio', { name: '跟随系统' }))
    await waitFor(() => expect(patchedMe(fetchMock, '{"theme":"system"}')).toBe(true))
    fireEvent.click(screen.getByRole('radio', { name: 'English' }))
    await waitFor(() => expect(i18n.language).toBe('en'))
    await waitFor(() => expect(patchedMe(fetchMock, '{"locale":"en"}')).toBe(true))
  })

  it('signOutSitsBetweenSearchAndTheAvatar', async () => {
    const { fetchMock, router } = renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    const signOut = await within(rail).findByRole('button', { name: '退出登录' })
    // 顺序：搜索、退出登录、头像
    const bottom = signOut.parentElement!
    expect([...bottom.children].map((el) => el.getAttribute('aria-label'))).toEqual(['搜索', '退出登录', '设置'])
    fireEvent.click(signOut)
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/auth/logout' && init?.method === 'POST')).toBe(true))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('adminIsOnTheRailUnderCalendarForAdminsOnly', async () => {
    const { router } = renderAt('/chat', backend(me({ role: 'superadmin' })))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '管理' })
    const names = within(rail)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(names.slice(-2)).toEqual(['日历', '管理'])
    fireEvent.click(within(rail).getByRole('link', { name: '管理' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
  })

  it('noAdminOnTheRailForEmployees', async () => {
    renderAt('/chat', backend())
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '设置' })
    expect(within(rail).queryByRole('link', { name: '管理' })).not.toBeInTheDocument()
    expect(within(rail).queryByRole('link', { name: '公司' })).not.toBeInTheDocument()
  })

  it('companiesSitUnderAdminForSuperAdminsOnly', async () => {
    const { router } = renderAt('/chat', backend(me({ role: 'superadmin', platformAdmin: true })))
    const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
    await within(rail).findByRole('link', { name: '公司' })
    const names = within(rail)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(names.slice(-3)).toEqual(['日历', '管理', '公司'])
    fireEvent.click(within(rail).getByRole('link', { name: '公司' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/platform'))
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
    await router.navigate('/settings')
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/profile'))
  })
})
