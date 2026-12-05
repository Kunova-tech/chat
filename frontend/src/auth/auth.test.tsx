import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey, useLogin } from '../api/account'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { renderAt } from '../test/render'

const anonymous = (url: string) => {
  if (url === '/api/me') return { status: 401, body: { code: 'unauthenticated' } }
  if (url === '/api/auth/csrf') return { status: 204 }
  if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-01' } }
  return { status: 404, body: { code: 'unknown' } }
}

const me = (patch: Partial<Me> = {}): Me => ({
  id: 'u1',
  email: 'hms@kunzz.example',
  username: 'hms',
  displayName: 'Hong Ming Soon',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  companyCode: 'kunzz',
  mustChangePassword: false,
  role: 'employee',
  platformAdmin: false,
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
  ...patch,
})

describe('sign in', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('sends people who are not signed in to the login page and remembers where they were going', async () => {
    const { router } = renderAt('/t/123/members', anonymous)

    expect(await screen.findByRole('heading', { name: '登录' })).toBeInTheDocument()
    expect(router.state.location.search).toBe('?next=%2Ft%2F123%2Fmembers')
  })

  it('logs in with a username', async () => {
    const { fetchMock } = renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') return { status: 200, body: me() }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-long-password' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/login')
      expect(call).toBeDefined()
      expect(JSON.parse(call![1]!.body as string)).toEqual({ username: 'hms@kunzz', password: 'a-long-password' })
    })
  })

  it('has no sign-up link and no email field type', async () => {
    renderAt('/login', anonymous)

    const field = await screen.findByLabelText('用户名')
    expect(field).not.toHaveAttribute('type', 'email')
    expect(screen.queryByRole('link', { name: '注册' })).not.toBeInTheDocument()
  })

  it('has an apply-for-an-account link to the company ID page', async () => {
    renderAt('/login', anonymous)

    expect(await screen.findByText(/还没有账号？/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '申请账号' })).toHaveAttribute('href', '/join')
    expect(screen.queryByText(/\/join\/<公司ID>/)).not.toBeInTheDocument()
  })

  it('drops the previous person’s cached data when someone else signs in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/auth/csrf') return new Response(null, { status: 204 })
        return new Response(JSON.stringify(me({ id: 'u2', companyCode: 'acme' })), { status: 200 })
      }),
    )
    const client = new QueryClient()
    // 上一个人被踢下线了（缓存里的用户已经清掉），可他公司的管理后台列表还在缓存里
    client.setQueryData(meKey, null)
    client.setQueryData(['admin', 'employees'], [{ id: 'x', displayName: 'Previous Company Person' }])
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useLogin(), { wrapper })

    await act(() => result.current.mutateAsync({ username: 'boss@acme', password: 'a-long-password' }))

    expect(client.getQueryData(['admin', 'employees'])).toBeUndefined()
    expect(client.getQueryData<Me>(meKey)?.id).toBe('u2')
  })

  it('sends a kicked-out tab back to the login page and keeps where it was', async () => {
    const { router } = renderAt('/t/t1', (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      // 管理员刚停用了这个人：他的会话没了，之后的接口都回 401
      if (url === '/api/teams') return { status: 401, body: { code: 'unauthenticated' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '登录' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe('?next=%2Ft%2Ft1')
  })

  it('keeps the destination when the first login must set a password', async () => {
    let current: Me | null = null
    const { router } = renderAt('/login?next=%2Finvite%2Fabc', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        current = me({ mustChangePassword: true })
        return { status: 200, body: current }
      }
      if (url === '/api/me/password/initial' && init?.method === 'POST') {
        current = me()
        return { status: 204 }
      }
      if (url === '/api/me' && current) return { status: 200, body: current }
      if (url.startsWith('/api/invites/')) return { status: 404, body: { code: 'invite_not_found' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'temp-password-1' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await screen.findByRole('heading', { name: '设置新密码' })
    expect(router.state.location.pathname).toBe('/set-password')
    expect(router.state.location.search).toBe('?next=%2Finvite%2Fabc')

    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'brand-new-password' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'brand-new-password' } })
    fireEvent.click(screen.getByRole('button', { name: '保存新密码' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/invite/abc'))
  })

  it('shows a plain message when the password is wrong', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 401, body: { code: 'invalid_credentials' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'not-the-password' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('用户名或密码不对。')
  })

  it('shows the expired temp password message', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 401, body: { code: 'temp_password_expired' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'old-temp-pass' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('临时密码已过期，请联系管理员重新发送')
  })

  it('tells people how long to wait when the account is locked', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 429, body: { code: 'too_many_attempts' }, headers: { 'Retry-After': '840' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'whatever-123' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('14 分钟后再试')
  })
})

describe('forgot password', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('asks for a username', async () => {
    renderAt('/forgot-password', (url, init) => {
      if (url === '/api/auth/password/forgot' && init?.method === 'POST') {
        return { status: 409, body: { code: 'temp_password_unchanged' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.click(screen.getByRole('button', { name: '发送链接' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('请联系管理员重新发送')
  })

  it('sends the username', async () => {
    const { fetchMock } = renderAt('/forgot-password', (url, init) => {
      if (url === '/api/auth/password/forgot' && init?.method === 'POST') return { status: 202 }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'hms@kunzz' } })
    fireEvent.click(screen.getByRole('button', { name: '发送链接' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/password/forgot')
      expect(JSON.parse(call![1]!.body as string)).toEqual({ username: 'hms@kunzz' })
    })
  })
})

describe('first password', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('sends must-change users to set-password', async () => {
    const { router } = renderAt('/t/x', (url) => {
      if (url === '/api/me') return { status: 200, body: me({ mustChangePassword: true }) }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '设置新密码' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/set-password')
    // 管理员重发临时密码以后也会来这里，不说「第一次登录」
    expect(screen.getByText('你用临时密码登录了，先设一个自己的密码。')).toBeInTheDocument()
  })

  it('does not ask for consent or teams while the password must change', async () => {
    const { fetchMock } = renderAt('/consent', (url) => {
      if (url === '/api/me') return { status: 200, body: me({ mustChangePassword: true, policyAccepted: false }) }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '设置新密码' })).toBeInTheDocument()
    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls.filter((u) => u !== '/api/me')).toEqual([])
  })

  it('set-password needs matching passwords', async () => {
    let current = me({ mustChangePassword: true })
    const { fetchMock, router } = renderAt('/set-password', (url, init) => {
      if (url === '/api/me/password/initial' && init?.method === 'POST') {
        current = me()
        return { status: 204 }
      }
      if (url === '/api/me') return { status: 200, body: current }
      if (url === '/api/auth/csrf') return { status: 204 }
      if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'T', role: 'member', memberCount: 1 }] }
      return { status: 404, body: { code: 'unknown' } }
    })

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'brand-new-password' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'brand-new-passwore' } })
    expect(screen.getByText('两次输入的密码不一样')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存新密码' })).toBeDisabled()
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/me/password/initial')).toBe(false)

    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'brand-new-password' } })
    fireEvent.click(screen.getByRole('button', { name: '保存新密码' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/me/password/initial')
      expect(JSON.parse(call![1]!.body as string)).toEqual({ newPassword: 'brand-new-password' })
    })
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/set-password'))
  })

  it('moves on when the password was already set', async () => {
    let current = me({ mustChangePassword: true })
    const { router } = renderAt('/set-password', (url, init) => {
      if (url === '/api/me/password/initial' && init?.method === 'POST') {
        current = me()
        return { status: 409, body: { code: 'password_already_set' } }
      }
      if (url === '/api/me') return { status: 200, body: current }
      if (url === '/api/auth/csrf') return { status: 204 }
      if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'T', role: 'member', memberCount: 1 }] }
      return { status: 404, body: { code: 'unknown' } }
    })

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'brand-new-password' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'brand-new-password' } })
    fireEvent.click(screen.getByRole('button', { name: '保存新密码' }))

    await waitFor(() => expect(router.state.location.pathname).not.toBe('/set-password'))
  })

  it('has a sign-out button', async () => {
    const { fetchMock, router } = renderAt('/set-password', (url, init) => {
      if (url === '/api/me') return { status: 200, body: me({ mustChangePassword: true }) }
      if (url === '/api/auth/logout' && init?.method === 'POST') return { status: 204 }
      return anonymous(url)
    })

    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/logout')).toBe(true))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('moves to set-password when any call answers password_change_required', async () => {
    let calls = 0
    const { router } = renderAt('/profile', (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url === '/api/teams') {
        calls++
        return { status: 403, body: { code: 'password_change_required' } }
      }
      return anonymous(url)
    })

    await waitFor(() => expect(router.state.location.pathname).toBe('/set-password'))
    expect(calls).toBeGreaterThan(0)
  })
})

describe('apply to join', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  const company = { code: 'kunzz', name: 'Kunzz Holdings Sdn.Bhd' }
  const known = (url: string) => {
    if (url === '/api/companies/kunzz') return { status: 200, body: company }
    return anonymous(url)
  }

  it('apply page shows the company', async () => {
    renderAt('/join/kunzz', known)

    expect(await screen.findByRole('heading', { name: '申请加入 Kunzz Holdings Sdn.Bhd' })).toBeInTheDocument()
    expect(screen.queryByLabelText('密码')).not.toBeInTheDocument()
  })

  it('invalid company link', async () => {
    renderAt('/join/nope', (url) => {
      if (url === '/api/companies/nope') return { status: 404, body: { code: 'company_not_found' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '链接无效' })).toBeInTheDocument()
    expect(screen.queryByLabelText('邮箱')).not.toBeInTheDocument()
  })

  async function fill() {
    fireEvent.change(await screen.findByLabelText('真名'), { target: { value: '  Hong Ming Soon ' } })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'hms@example.com' } })
  }

  it('apply sends name and email', async () => {
    const { fetchMock } = renderAt('/join/kunzz', (url, init) => {
      if (url === '/api/companies/kunzz/applications' && init?.method === 'POST') return { status: 202 }
      return known(url)
    })

    await fill()
    const button = screen.getByRole('button', { name: '提交申请' })
    expect(button).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button)

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/companies/kunzz/applications')
      expect(JSON.parse(call![1]!.body as string)).toEqual({
        displayName: 'Hong Ming Soon',
        email: 'hms@example.com',
        locale: 'zh-CN',
        policyVersion: '2026-12-01',
      })
    })
    expect(await screen.findByText('已提交，审核通过后会把登录信息发到 hms@example.com')).toBeInTheDocument()
    expect(screen.queryByLabelText('邮箱')).not.toBeInTheDocument()
  })

  it('asks to tick again when the privacy notice changed', async () => {
    let version = '2026-12-01'
    renderAt('/join/kunzz', (url, init) => {
      if (url === '/api/privacy/policy') return { status: 200, body: { version } }
      if (url === '/api/companies/kunzz/applications' && init?.method === 'POST') {
        version = '2026-12-09'
        return { status: 409, body: { code: 'policy_outdated' } }
      }
      return known(url)
    })

    await fill()
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '提交申请' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('隐私说明刚更新过')
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeChecked())
    expect(screen.getByRole('button', { name: '提交申请' })).toBeDisabled()
  })
})

describe('apply for an account (company ID first)', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  const companyCalls = (fetchMock: ReturnType<typeof renderAt>['fetchMock']) =>
    fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/companies/'))

  it('goes from the login page to the company ID page', async () => {
    const { router } = renderAt('/login', anonymous)

    fireEvent.click(await screen.findByRole('link', { name: '申请账号' }))

    expect(await screen.findByRole('heading', { name: '申请账号' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/join')
    expect(screen.getByText('问公司的管理员要，比如 kunzz')).toBeInTheDocument()
  })

  it('checks the format before asking the server', async () => {
    const { fetchMock } = renderAt('/join', anonymous)

    fireEvent.change(await screen.findByLabelText('公司 ID'), { target: { value: 'Kunzz Holdings' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    expect(await screen.findByText('公司 ID 是 2 到 20 位小写字母、数字或 -，比如 kunzz')).toHaveClass('field-error')
    expect(companyCalls(fetchMock)).toHaveLength(0)
  })

  it('says when there is no such company', async () => {
    const { router } = renderAt('/join', (url) => {
      if (url === '/api/companies/nope') return { status: 404, body: { code: 'company_not_found' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('公司 ID'), { target: { value: ' nope ' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    expect(await screen.findByText('没有这个公司 ID，请再问一下管理员')).toHaveClass('field-error')
    expect(router.state.location.pathname).toBe('/join')
  })

  it('uses the usual message when the server cannot be reached', async () => {
    renderAt('/join', (url) => {
      if (url === '/api/companies/kunzz') throw new TypeError('Failed to fetch')
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('公司 ID'), { target: { value: 'kunzz' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('连不上服务器，检查网络后再试。')
  })

  it('finds the company, trims and lowercases the ID, and continues to the apply form', async () => {
    const { router, fetchMock } = renderAt('/join', (url) => {
      if (url === '/api/companies/kunzz') return { status: 200, body: { code: 'kunzz', name: 'Kunzz Holdings Sdn.Bhd' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('公司 ID'), { target: { value: '  KUNZZ ' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/join/kunzz'))
    expect(await screen.findByRole('heading', { name: '申请加入 Kunzz Holdings Sdn.Bhd' })).toBeInTheDocument()
    // 申请页用的是同一份缓存，不再问一次
    expect(companyCalls(fetchMock)).toHaveLength(1)
  })
})

describe('invite link', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  const token = 'abcdefghijklmnopqrstuvwx'

  it('invite page sends guests to login', async () => {
    const { router } = renderAt(`/invite/${token}`, (url) => {
      if (url.startsWith('/api/invites/')) return { status: 401, body: { code: 'unauthenticated' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '登录' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe(`?next=%2Finvite%2F${token}`)
  })

  it('shows the team and inviter to a signed-in colleague', async () => {
    renderAt(`/invite/${token}`, (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url === `/api/invites/${token}`) {
        return {
          status: 200,
          body: { teamName: '产品部', inviterName: '林雨', role: 'member', memberCount: 8, teamId: 't1', alreadyMember: false },
        }
      }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '林雨 邀请你加入' })).toBeInTheDocument()
    expect(screen.getByText('产品部')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '加入 产品部' })).toBeInTheDocument()
  })

  it('shows two letters on the avatar of a latin team name', async () => {
    renderAt(`/invite/${token}`, (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url === `/api/invites/${token}`) {
        return {
          status: 200,
          body: { teamName: 'Design Team North', inviterName: 'Ana', role: 'member', memberCount: 3, teamId: 't1', alreadyMember: false },
        }
      }
      return anonymous(url)
    })

    await screen.findByRole('heading', { name: 'Ana 邀请你加入' })
    expect(document.querySelector('.join-team .avatar')).toHaveTextContent(/^DN$/)
  })

  it('says the invite does not exist when it is unknown or from another company', async () => {
    renderAt(`/invite/${token}`, (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url.startsWith('/api/invites/')) return { status: 404, body: { code: 'invite_not_found' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '邀请不存在' })).toBeInTheDocument()
  })

  it('explains when the link no longer works', async () => {
    renderAt(`/invite/${token}`, (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url.startsWith('/api/invites/')) return { status: 410, body: { code: 'invite_invalid' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '邀请链接已失效' })).toBeInTheDocument()
  })

  it('does not call a server error an invalid link, and offers a retry', async () => {
    let broken = true
    renderAt(`/invite/${token}`, (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url.startsWith('/api/invites/') && broken) return { status: 500, body: { code: 'internal' } }
      if (url.startsWith('/api/invites/')) {
        return {
          status: 200,
          body: { teamName: '产品部', inviterName: '林雨', role: 'member', memberCount: 8, teamId: 't1', alreadyMember: false },
        }
      }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '出错了，再试一次。' })).toBeInTheDocument()
    expect(screen.queryByText('邀请链接已失效')).not.toBeInTheDocument()
    broken = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('heading', { name: '林雨 邀请你加入' })).toBeInTheDocument()
  })
})

describe('server down', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('says the server cannot be reached instead of spinning forever, and retries', async () => {
    let down = true
    renderAt('/t/123', (url) => {
      if (url === '/api/me' && down) return { status: 500, body: { code: 'internal' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '连不上服务器' })).toBeInTheDocument()
    down = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('heading', { name: '登录' })).toBeInTheDocument()
  })
})
