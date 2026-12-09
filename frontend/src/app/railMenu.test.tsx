import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'

// 电脑版左边栏最下面的头像菜单：名片、通知、免打扰、深浅色三选一、语言、关于、退出登录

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

const openMenu = async () => {
  const button = await screen.findByRole('button', { name: '打开我的菜单' })
  fireEvent.click(button)
  return { button, menu: await screen.findByRole('menu', { name: '我的菜单' }) }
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

describe('rail avatar menu', () => {
  it('opensFromTheAvatarWithCardAndRows', async () => {
    renderAt('/chat', backend())
    const button = await screen.findByRole('button', { name: '打开我的菜单' })
    expect(button).toHaveAttribute('aria-haspopup', 'menu')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    // 左边栏下面不再有单独的退出、语言、深浅色按钮
    expect(screen.queryByRole('button', { name: '退出登录' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '语言' })).not.toBeInTheDocument()
    const { menu } = await openMenu()
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const card = within(menu).getByRole('menuitem', { name: '个人资料' })
    expect(card).toHaveTextContent('Ana')
    expect(card).toHaveTextContent('ana@kunzz.example')
    expect(within(menu).getByRole('menuitem', { name: '通知' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: '免打扰' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: '关于' })).toBeInTheDocument()
    expect(within(menu).getAllByRole('menuitemradio').map((r) => r.textContent)).toEqual([
      '跟随系统',
      '深色',
      '浅色',
      '中文',
      'English',
    ])
    expect(within(menu).getByRole('menuitemradio', { name: '跟随系统' })).toHaveAttribute('aria-checked', 'true')
    expect(within(menu).getByRole('menuitemradio', { name: '中文' })).toHaveAttribute('aria-checked', 'true')
    expect(within(menu).getByRole('menuitem', { name: '退出登录' })).toHaveClass('is-danger')
  })

  it('nameCardGoesToProfileAndSettingsItemsToTheirPages', async () => {
    const { router } = renderAt('/chat', backend())
    let { menu } = await openMenu()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '通知' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/notifications'))
    ;({ menu } = await openMenu())
    fireEvent.click(within(menu).getByRole('menuitem', { name: '免打扰' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/quiet'))
    ;({ menu } = await openMenu())
    fireEvent.click(within(menu).getByRole('menuitem', { name: '关于' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/about'))
    ;({ menu } = await openMenu())
    fireEvent.click(within(menu).getByRole('menuitem', { name: '个人资料' }))
    await waitFor(() => expect(router.state.location.hash).toBe(''))
    expect(router.state.location.pathname).toBe('/profile')
  })

  it('themeChoiceKeepsFollowSystemAndSavesToTheAccount', async () => {
    const { fetchMock } = renderAt('/chat', backend())
    let { menu } = await openMenu()
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: '深色' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url, init]) => url === '/api/me' && init?.method === 'PATCH' && init.body === '{"theme":"dark"}'),
      ).toBe(true),
    )
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    ;({ menu } = await openMenu())
    expect(within(menu).getByRole('menuitemradio', { name: '深色' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: '跟随系统' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url, init]) => url === '/api/me' && init?.method === 'PATCH' && init.body === '{"theme":"system"}'),
      ).toBe(true),
    )
  })

  it('switchesLanguage', async () => {
    const { fetchMock } = renderAt('/chat', backend())
    const { menu } = await openMenu()
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'English' }))
    await waitFor(() => expect(i18n.language).toBe('en'))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url, init]) => url === '/api/me' && init?.method === 'PATCH' && init.body === '{"locale":"en"}'),
      ).toBe(true),
    )
  })

  it('signOutPostsLogoutAndGoesToLogin', async () => {
    const { fetchMock, router } = renderAt('/chat', backend())
    const { menu } = await openMenu()
    fireEvent.click(within(menu).getByRole('menuitem', { name: '退出登录' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/auth/logout' && init?.method === 'POST')).toBe(true))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('adminItemOnlyForAdminsAndGoesToAdmin', async () => {
    const { router } = renderAt('/chat', backend(me({ role: 'superadmin' })))
    // 竖栏上不再有管理后台的链接，它在头像菜单里（免打扰后面）
    await screen.findByRole('button', { name: '打开我的菜单' })
    expect(screen.queryByRole('link', { name: '管理后台' })).not.toBeInTheDocument()
    const { menu } = await openMenu()
    const names = within(menu).getAllByRole('menuitem').map((i) => i.getAttribute('aria-label') ?? i.textContent)
    expect(names.slice(0, 4)).toEqual(['个人资料', '通知', '免打扰', '管理后台'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: '管理后台' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
  })

  it('noAdminItemForEmployees', async () => {
    renderAt('/chat', backend())
    const { menu } = await openMenu()
    expect(within(menu).queryByRole('menuitem', { name: '管理后台' })).not.toBeInTheDocument()
  })

  it('escClosesAndReturnsFocusToTheAvatar', async () => {
    renderAt('/chat', backend())
    const { button, menu } = await openMenu()
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('clickingOutsideCloses', async () => {
    renderAt('/chat', backend())
    await openMenu()
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  })
})
