import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey, useLogin, useSetPasswordWithLink } from '../api/account'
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
  displayName: 'Hong Ming Soon',
  companyName: 'Kunzz Holdings Sdn.Bhd',
  role: 'employee',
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

  it('login sends email', async () => {
    const { fetchMock } = renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') return { status: 200, body: me() }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'hms@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-long-password' } })
    expect(screen.queryByText(/用户名/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/login')
      expect(call).toBeDefined()
      expect(JSON.parse(call![1]!.body as string)).toEqual({ email: 'hms@kunzz.example', password: 'a-long-password' })
    })
  })

  it('has an email field and no sign-up link', async () => {
    renderAt('/login', anonymous)

    const field = await screen.findByLabelText('邮箱')
    expect(field).toHaveAttribute('type', 'email')
    expect(field).toHaveAttribute('autocomplete', 'username')
    expect(screen.queryByRole('link', { name: '注册' })).not.toBeInTheDocument()
  })

  it('has an apply-for-an-account link to the apply page', async () => {
    renderAt('/login', anonymous)

    expect(await screen.findByText(/还没有账号？/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '申请账号' })).toHaveAttribute('href', '/join')
  })

  it('drops the previous person’s cached data when someone else signs in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/auth/csrf') return new Response(null, { status: 204 })
        return new Response(JSON.stringify(me({ id: 'u2' })), { status: 200 })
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

    await act(() => result.current.mutateAsync({ email: 'boss@acme.example', password: 'a-long-password' }))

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

  it('goes straight to where the person was going', async () => {
    let current: Me | null = null
    const { router } = renderAt('/login?next=%2Finvite%2Fabc', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        current = me()
        return { status: 200, body: current }
      }
      if (url === '/api/me' && current) return { status: 200, body: current }
      if (url.startsWith('/api/invites/')) return { status: 404, body: { code: 'invite_not_found' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'hms@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-long-password' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/invite/abc'))
  })

  it('shows a plain message when the password is wrong', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 401, body: { code: 'invalid_credentials' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'hms@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'not-the-password' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('邮箱或密码不对。')
  })

  it('tells people how long to wait when the account is locked', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 429, body: { code: 'too_many_attempts' }, headers: { 'Retry-After': '840' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'hms@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'whatever-123' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('14 分钟后再试')
  })
})

describe('forgot password', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('forgot password sends email', async () => {
    const { fetchMock } = renderAt('/forgot-password', (url, init) => {
      if (url === '/api/auth/password/forgot' && init?.method === 'POST') return { status: 202 }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'hms@kunzz.example' } })
    expect(screen.queryByText(/用户名/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '发送链接' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/password/forgot')
      expect(JSON.parse(call![1]!.body as string)).toEqual({ email: 'hms@kunzz.example' })
    })
    expect(await screen.findByRole('heading', { name: '查收邮件' })).toBeInTheDocument()
  })
})

describe('set-password link', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  const CHECK = '/api/auth/password/set/check'
  const SET = '/api/auth/password/set'
  const bodyOf = (call: unknown[] | undefined) => JSON.parse((call![1] as RequestInit).body as string)

  it('set-password link: shows greeting then signs in', async () => {
    let current: Me | null = null
    const { fetchMock, router } = renderAt('/set-password?token=tok123', (url, init) => {
      if (url === CHECK && init?.method === 'POST') return { status: 200, body: { displayName: '林小明' } }
      if (url === SET && init?.method === 'POST') {
        current = me({ displayName: '林小明' })
        return { status: 200, body: current }
      }
      if (url === '/api/me' && current) return { status: 200, body: current }
      if (url === '/api/teams') return { status: 200, body: [{ id: 't1', name: 'T', role: 'member', memberCount: 1 }] }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '设置密码' })).toBeInTheDocument()
    expect(screen.getByText(/林小明，你好/)).toBeInTheDocument()
    expect(bodyOf(fetchMock.mock.calls.find(([url]) => url === CHECK))).toEqual({ token: 'tok123' })

    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'brand-new-pass' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'brand-new-pass' } })
    fireEvent.click(screen.getByRole('button', { name: '保存新密码' }))

    await waitFor(() => {
      expect(bodyOf(fetchMock.mock.calls.find(([url]) => url === SET))).toEqual({
        token: 'tok123',
        password: 'brand-new-pass',
      })
    })
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/set-password'))
    expect(router.state.location.pathname).toBe('/t/t1')
  })

  it('set-password link: needs matching passwords of at least 10 characters', async () => {
    renderAt('/set-password?token=tok123', (url) => {
      if (url === CHECK) return { status: 200, body: { displayName: '林小明' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'short' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'shorty' } })
    expect(screen.getByText('两次输入的密码不一样')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存新密码' })).toBeDisabled()
  })

  it('set-password link: invalid link', async () => {
    renderAt('/set-password?token=old', (url) => {
      if (url === CHECK) return { status: 410, body: { code: 'token_invalid' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '链接已失效' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '重新发一封' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.queryByLabelText('新密码')).not.toBeInTheDocument()
  })

  it('set-password link: too many attempts says how long to wait, not that the network is down', async () => {
    renderAt('/set-password?token=tok123', (url) => {
      if (url === CHECK) {
        return { status: 429, body: { code: 'too_many_attempts' }, headers: { 'Retry-After': '840' } }
      }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '尝试次数太多，14 分钟后再试。' })).toBeInTheDocument()
    expect(screen.queryByText(/连不上服务器/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  it('set-password link: invalid link also tells people to ask the admin', async () => {
    renderAt('/set-password?token=old', (url) => {
      if (url === CHECK) return { status: 410, body: { code: 'token_invalid' } }
      return anonymous(url)
    })

    expect(await screen.findByText(/请管理员重发/)).toBeInTheDocument()
  })

  it('set-password link: no token at all counts as an invalid link', async () => {
    const { fetchMock } = renderAt('/set-password', anonymous)

    expect(await screen.findByRole('heading', { name: '链接已失效' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => url === CHECK)).toBe(false)
  })

  it('set-password link: used in another tab', async () => {
    renderAt('/set-password?token=tok123', (url, init) => {
      if (url === CHECK) return { status: 200, body: { displayName: '林小明' } }
      if (url === SET && init?.method === 'POST') return { status: 410, body: { code: 'token_invalid' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'brand-new-pass' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'brand-new-pass' } })
    fireEvent.click(screen.getByRole('button', { name: '保存新密码' }))

    expect(await screen.findByRole('heading', { name: '链接已失效' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '重新发一封' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.queryByLabelText('新密码')).not.toBeInTheDocument()
  })

  it('set-password link: replaces the previous user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/auth/csrf') return new Response(null, { status: 204 })
        return new Response(JSON.stringify(me({ id: 'u2', displayName: 'B' })), { status: 200 })
      }),
    )
    const client = new QueryClient()
    client.setQueryData(meKey, me({ id: 'u1', displayName: 'A' }))
    client.setQueryData(['teams'], [{ id: 't1', name: 'A 的团队', role: 'admin', memberCount: 1 }])
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useSetPasswordWithLink(), { wrapper })

    await act(() => result.current.mutateAsync({ token: 'tok', password: 'brand-new-pass' }))

    expect(client.getQueryData(['teams'])).toBeUndefined()
    expect(client.getQueryData<Me>(meKey)?.id).toBe('u2')
  })

  it('does not wrap the page in a sign-in guard: a signed-in person still sees it', async () => {
    renderAt('/set-password?token=tok123', (url) => {
      if (url === CHECK) return { status: 200, body: { displayName: '林小明' } }
      if (url === '/api/me') return { status: 200, body: me() }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '设置密码' })).toBeInTheDocument()
  })
})

describe('apply for an account', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  async function fill() {
    fireEvent.change(await screen.findByLabelText('真名'), { target: { value: '  Hong Ming Soon ' } })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'hms@example.com' } })
  }

  it('apply without company', async () => {
    const { fetchMock } = renderAt('/join', (url, init) => {
      if (url === '/api/applications' && init?.method === 'POST') return { status: 202 }
      return anonymous(url)
    })

    await fill()
    expect(screen.queryByLabelText('公司 ID')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('密码')).not.toBeInTheDocument()
    const button = screen.getByRole('button', { name: '提交申请' })
    expect(button).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button)

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/applications')
      expect(JSON.parse(call![1]!.body as string)).toEqual({
        displayName: 'Hong Ming Soon',
        email: 'hms@example.com',
        locale: 'zh-CN',
        policyVersion: '2026-12-01',
      })
    })
    expect(await screen.findByText('已提交，审核通过后会把设置密码的链接发到 hms@example.com')).toBeInTheDocument()
    expect(screen.queryByLabelText('邮箱')).not.toBeInTheDocument()
  })

  it('the old company link goes to the apply page', async () => {
    const { router } = renderAt('/join/kunzz', anonymous)

    expect(await screen.findByLabelText('真名')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/join')
  })

  it('says when the person already has a pending application', async () => {
    renderAt('/join', (url, init) => {
      if (url === '/api/applications' && init?.method === 'POST') return { status: 409, body: { code: 'application_pending' } }
      return anonymous(url)
    })

    await fill()
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '提交申请' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('这个邮箱已经提交过申请')
  })

  it('asks to tick again when the privacy notice changed', async () => {
    let version = '2026-12-01'
    renderAt('/join', (url, init) => {
      if (url === '/api/privacy/policy') return { status: 200, body: { version } }
      if (url === '/api/applications' && init?.method === 'POST') {
        version = '2026-12-09'
        return { status: 409, body: { code: 'policy_outdated' } }
      }
      return anonymous(url)
    })

    await fill()
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '提交申请' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('隐私说明刚更新过')
    await waitFor(() => expect(screen.getByRole('checkbox')).not.toBeChecked())
    expect(screen.getByRole('button', { name: '提交申请' })).toBeDisabled()
  })

  it('goes from the login page to the apply page', async () => {
    const { router } = renderAt('/login', anonymous)

    fireEvent.click(await screen.findByRole('link', { name: '申请账号' }))

    expect(await screen.findByLabelText('真名')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/join')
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
