import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { renderAt } from '../test/render'

const anonymous = (url: string) => {
  if (url === '/api/me') return { status: 401, body: { code: 'unauthenticated' } }
  if (url === '/api/auth/csrf') return { status: 204 }
  if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-01' } }
  return { status: 404, body: { code: 'unknown' } }
}

describe('sign in', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('sends people who are not signed in to the login page and remembers where they were going', async () => {
    const { router } = renderAt('/t/123/members', anonymous)

    expect(await screen.findByRole('heading', { name: '登录' })).toBeInTheDocument()
    expect(router.state.location.search).toBe('?next=%2Ft%2F123%2Fmembers')
  })

  it('shows a plain message when the password is wrong', async () => {
    renderAt('/login', (url, init) => {
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return { status: 401, body: { code: 'invalid_credentials' } }
      }
      return anonymous(url)
    })

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'ana@example.com' } })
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

    fireEvent.change(await screen.findByLabelText('邮箱'), { target: { value: 'ana@example.com' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'whatever-123' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('14 分钟后再试')
  })

  it('keeps the sign-up button disabled until the privacy notice is accepted', async () => {
    renderAt('/register', anonymous)

    fireEvent.change(await screen.findByLabelText('你的名字'), { target: { value: 'Ana' } })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'ana@example.com' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'long-enough-pw' } })
    const submit = screen.getByRole('button', { name: '创建账号' })
    expect(submit).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox'))
    expect(submit).toBeEnabled()
  })
})

describe('invite link', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => vi.unstubAllGlobals())

  it('shows the team and inviter before signing in', async () => {
    renderAt('/invite/abcdefghijklmnopqrstuvwx', (url) => {
      if (url === '/api/invites/abcdefghijklmnopqrstuvwx') {
        return { status: 200, body: { teamName: '产品部', inviterName: '林雨', role: 'member', memberCount: 8 } }
      }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '林雨 邀请你加入' })).toBeInTheDocument()
    expect(screen.getByText('产品部')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '登录后加入' })).toHaveAttribute(
      'href',
      '/login?next=%2Finvite%2Fabcdefghijklmnopqrstuvwx',
    )
  })

  it('explains when the link no longer works', async () => {
    renderAt('/invite/abcdefghijklmnopqrstuvwx', (url) => {
      if (url.startsWith('/api/invites/')) return { status: 410, body: { code: 'invite_invalid' } }
      return anonymous(url)
    })

    expect(await screen.findByRole('heading', { name: '邀请链接已失效' })).toBeInTheDocument()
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
