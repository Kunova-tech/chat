import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meKey, useLogin, useSetPasswordWithLink } from '../api/account'
import type { Me } from '../api/types'
import i18n from '../i18n'
import { serverDownRetry } from '../app/serverDownRetry'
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

    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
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

  it('covers the notch on the login page so it can pad below the status bar, and puts it back after', async () => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'viewport'
      meta.content = 'width=device-width, initial-scale=1.0'
      document.head.append(meta)
    }
    renderAt('/login', anonymous)
    await screen.findByRole('heading', { name: '登录 Chat' })
    expect(meta.content).toContain('viewport-fit=cover')
    cleanup()
    expect(meta.content).not.toContain('viewport-fit=cover')
  })

  it('has an email field and no sign-up link', async () => {
    renderAt('/login', anonymous)

    const field = await screen.findByLabelText('邮箱')
    expect(field).toHaveAttribute('type', 'email')
    expect(field).toHaveAttribute('autocomplete', 'username')
    expect(screen.queryByRole('link', { name: '注册' })).not.toBeInTheDocument()
  })

  it('says the admin opens accounts, with no apply link', async () => {
    renderAt('/login', anonymous)

    expect(await screen.findByText(/没有账号？请联系管理员添加/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '申请账号' })).not.toBeInTheDocument()
  })

  it('says when the temporary password has expired', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 401, body: { code: 'temp_password_expired' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'new@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'Temp1234ab' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('临时密码已经过期了，请管理员重新发一个。')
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

    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe('?next=%2Ft%2Ft1')
  })

  it('goes straight to where the person was going', async () => {
    let current: Me | null = null
    const { router } = renderAt('/login?next=%2Fprofile', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        current = me()
        return { status: 200, body: current }
      }
      if (url === '/api/me' && current) return { status: 200, body: current }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'hms@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-long-password' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/profile'))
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

    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'Brand-new-pass' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'Brand-new-pass' } })
    fireEvent.click(screen.getByRole('button', { name: '保存新密码' }))

    await waitFor(() => {
      expect(bodyOf(fetchMock.mock.calls.find(([url]) => url === SET))).toEqual({
        token: 'tok123',
        password: 'Brand-new-pass',
      })
    })
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/set-password'))
    // 首页是「聊天」，有没有团队都一样
    expect(router.state.location.pathname).toBe('/chat')
  })

  it('set-password link: needs matching passwords of at least 6 characters', async () => {
    renderAt('/set-password?token=tok123', (url) => {
      if (url === CHECK) return { status: 200, body: { displayName: '林小明' } }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'Short' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'Shorty' } })
    expect(screen.getByText('两次输入的密码不一样')).toBeInTheDocument()
    expect(screen.getByText('密码至少 6 个字符')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存新密码' })).toBeDisabled()
  })

  it('set-password link: needs both upper- and lowercase letters', async () => {
    renderAt('/set-password?token=tok123', (url) => {
      if (url === CHECK) return { status: 200, body: { displayName: '林小明' } }
      return anonymous(url)
    })

    expect(await screen.findByText('至少 6 个字符，要有大写和小写字母')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: '保存新密码' })
    for (const weak of ['abcdef', 'ABCDEF', '123456']) {
      fireEvent.change(screen.getByLabelText('新密码'), { target: { value: weak } })
      fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: weak } })
      expect(screen.getByText('密码要同时有大写和小写字母')).toBeInTheDocument()
      expect(save).toBeDisabled()
    }

    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'Abcdef' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'Abcdef' } })
    expect(screen.queryByText('密码要同时有大写和小写字母')).not.toBeInTheDocument()
    expect(save).toBeEnabled()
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

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'Brand-new-pass' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'Brand-new-pass' } })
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

    await act(() => result.current.mutateAsync({ token: 'tok', password: 'Brand-new-pass' }))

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

describe('temporary password', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it.each(['/join', '/join/kunzz'])('the old apply link %s goes to the login page', async (path) => {
    const { router } = renderAt(path, anonymous)
    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('someone on a temporary password must choose their own first, then agrees to the privacy notice', async () => {
    let current = me({ mustChangePassword: true, policyAccepted: false })
    const { fetchMock, router } = renderAt('/chat', (url, init) => {
      if (url === '/api/me') return { status: 200, body: current }
      if (url === '/api/me/password/initial' && init?.method === 'POST') {
        current = me({ mustChangePassword: false, policyAccepted: false })
        return { status: 204 }
      }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '设置你自己的密码' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/change-password')
    expect(router.state.location.search).toBe('?next=%2Fchat')
    const save = screen.getByRole('button', { name: '保存并进入' })
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'my-own-password' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'my-own-password' } })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'My-own-password' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'My-own-password' } })
    fireEvent.click(save)

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/me/password/initial')
      expect(JSON.parse(call![1]!.body as string)).toEqual({ newPassword: 'My-own-password' })
    })
    await waitFor(() => expect(router.state.location.pathname).toBe('/consent'))
  })

  it('shows the server’s reason when the new password is the temporary one', async () => {
    renderAt('/change-password', (url, init) => {
      if (url === '/api/me') return { status: 200, body: me({ mustChangePassword: true }) }
      if (url === '/api/me/password/initial' && init?.method === 'POST') {
        return { status: 400, body: { code: 'same_as_temporary' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('新密码'), { target: { value: 'Temp1234ab' } })
    fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: 'Temp1234ab' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并进入' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('新密码不能和临时密码一样。')
  })

  it('people who already chose their password skip the page', async () => {
    const { router } = renderAt('/change-password', (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url === '/api/teams' || url.startsWith('/api/conversations')) return { status: 200, body: [] }
      return anonymous(url)
    })

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })
})

describe('old links and the privacy notice', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('oldInviteLinkGoesHome: team invite links are gone, they open the home page', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const { router } = renderAt('/invite/abcdefghijklmnopqrstuvwx', (url) => {
      if (url === '/api/me') return { status: 200, body: me() }
      if (url === '/api/teams' || url === '/api/chats') return { status: 200, body: [] }
      if (url === '/api/presence/status') return { status: 200, body: {} }
      return anonymous(url)
    })

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
  })

  it('privacyMentionsEmail: colleagues can see your name, photo and email', async () => {
    const { zh } = await import('../i18n/zh')
    const { en } = await import('../i18n/en')
    const text = (sections: { body: string }[]) => sections.map((s) => s.body).join(' ')
    expect(text(zh.privacy.sections)).toContain('公司里的同事都能看到你的名字、头像和邮箱')
    expect(text(en.privacy.sections)).toContain('Colleagues in your company can see your name, profile photo and email')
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
    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
  })

  it('with who I am remembered on this device (local cache), no server still opens the app instead of the error page', async () => {
    const { client } = renderAt('/settings/profile', (url) => {
      if (url === '/api/me') return { status: 503 }
      return anonymous(url)
    })
    // chat/localCache.ts 在页面打开时把存着的「我是谁」放进来（标成旧的，照常去问服务器）
    act(() => client.setQueryData(meKey, me(), { updatedAt: 1 }))
    expect(await screen.findByRole('heading', { name: '个人资料' })).toBeInTheDocument()
    await waitFor(() => expect(client.getQueryState(meKey)?.status).toBe('error'))
    expect(screen.queryByText('连不上服务器')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '登录 Chat' })).not.toBeInTheDocument()
  })

  it('a moment of 502 (the server restarting for an update) is retried quietly, no error page', async () => {
    let failures = 2
    const { fetchMock } = renderAt('/t/123', (url) => {
      if (url === '/api/me' && failures > 0) {
        failures--
        return { status: 502 }
      }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
    expect(screen.queryByText('连不上服务器')).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([u]) => u === '/api/me')).toHaveLength(3)
  })

  it('the error page keeps trying by itself and comes back when the server does', async () => {
    serverDownRetry.everyMs = 50
    let down = true
    renderAt('/t/123', (url) => {
      if (url === '/api/me' && down) return { status: 503 }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '连不上服务器' })).toBeInTheDocument()
    down = false
    // 不点「重试」
    expect(await screen.findByRole('heading', { name: '登录 Chat' })).toBeInTheDocument()
    serverDownRetry.everyMs = 5000
  })
})
