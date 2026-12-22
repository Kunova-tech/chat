import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCallStore } from '../calls/callStore'
import i18n from '../i18n'
import { stubViewport } from '../test/media'
import { renderAt } from '../test/render'
import { adoptUser } from './account'
import { useSignOutPending } from './signOut'
import type { Me } from './types'

// 退出登录：服务器没确认之前不算退成，刷新也不会又登录着；通话不留给下一个人

const me: Me = {
  id: 'u1',
  email: 'ana@kunzz.example',
  displayName: 'Ana',
  companyName: 'Kunzz',
  role: 'employee',
  locale: 'zh-CN',
  theme: 'system',
  policyAccepted: true,
  avatarUrl: null,
}

/** 假的服务器：signedIn 就是 Cookie 还有没有效 */
function backend() {
  const server = { signedIn: true, down: false, logouts: 0 }
  const handler = (url: string) => {
    if (server.down && url === '/api/auth/logout') {
      server.logouts++
      return { status: 503, body: { code: 'unavailable' } }
    }
    if (url === '/api/auth/logout') {
      server.logouts++
      server.signedIn = false
      return { status: 204 }
    }
    if (url === '/api/auth/login') {
      server.signedIn = true
      return { status: 200, body: me }
    }
    if (url === '/api/me') return server.signedIn ? { status: 200, body: me } : { status: 401, body: { code: 'unauthenticated' } }
    if (url === '/api/auth/csrf') return { status: 204 }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    if (url === '/api/teams' || url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url.startsWith('/api/calls/')) return { status: 204 }
    return { status: 404, body: { code: 'unknown' } }
  }
  return { server, handler }
}

const info = { callId: 'k1', conversationId: 'c1', kind: 'voice' as const, livekitUrl: 'ws://x', token: 't' }
const NOTICE = /还没完全退出/

async function clickSignOut() {
  const rail = await screen.findByRole('navigation', { name: '聊天和团队' })
  fireEvent.click(await within(rail).findByRole('button', { name: '退出登录' }))
}

beforeEach(async () => {
  stubViewport(false)
  await i18n.changeLanguage('zh')
  localStorage.clear()
  useSignOutPending.setState({ pending: false })
  useCallStore.setState({ incoming: null, current: null, accepting: null })
})
afterEach(() => {
  // 先卸载页面再拿掉假的 serviceWorker，卸载时还要用它
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('sign out', () => {
  it('still tells the server when cancelling push fails', async () => {
    const { server, handler } = backend()
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('PushManager', function PushManager() {})
    vi.stubGlobal('Notification', Object.assign(function Notification() {}, { permission: 'default' }))
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: new Promise(() => undefined),
        getRegistration: () => Promise.reject(new Error('broken')),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    const { router } = renderAt('/chat', handler)
    await clickSignOut()
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(server.signedIn).toBe(false)
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })

  it('says so when the server did not confirm, stays signed out after a reload, and finishes once it is back', async () => {
    const { server, handler } = backend()
    server.down = true
    const first = renderAt('/chat', handler)
    await clickSignOut()
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/login'))
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(server.signedIn).toBe(true)

    // 刷新（重新问「我是谁」）：Cookie 还有效，也不能又进去
    await first.client.refetchQueries({ queryKey: ['me'] })
    expect(first.router.state.location.pathname).toBe('/login')
    expect(first.client.getQueryData(['me'])).toBeNull()

    server.down = false
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(server.signedIn).toBe(false))
    await waitFor(() => expect(screen.queryByText(NOTICE)).not.toBeInTheDocument())
    expect(localStorage.getItem('chat:sign-out-pending')).toBeNull()
  })

  it('signing in again drops the unfinished sign-out, so it cannot sign the new person out', async () => {
    const { server, handler } = backend()
    server.down = true
    const { router } = renderAt('/chat', handler)
    await clickSignOut()
    await screen.findByText(NOTICE)
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'bob@kunzz.example' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret-secret' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/chat'))
    server.down = false
    const before = server.logouts
    window.dispatchEvent(new Event('online'))
    await new Promise((r) => setTimeout(r, 20))
    expect(server.logouts).toBe(before)
    expect(server.signedIn).toBe(true)
  })
})

describe('calls and accounts', () => {
  it('signing out hangs up and forgets the call', async () => {
    const { handler } = backend()
    const { fetchMock, router } = renderAt('/chat', handler)
    await screen.findByRole('navigation', { name: '聊天和团队' })
    // 缩小着的通话；界面（LiveKit）在这里不画
    useCallStore.setState({ incoming: { callId: 'k2', conversationId: 'c2', kind: 'voice', callerId: 'u3' }, current: { joinInfo: info, minimized: true } })
    await clickSignOut()
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(useCallStore.getState()).toMatchObject({ incoming: null, current: null, accepting: null })
    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    const left = urls.findIndex((u) => u.includes('/calls/k1/leave'))
    expect(left).toBeGreaterThan(-1)
    expect(left).toBeLessThan(urls.indexOf('/api/auth/logout'))
  })

  it('somebody else signing in does not get the call of the one who was kicked out', () => {
    adoptUser('u1')
    useCallStore.setState({ current: { joinInfo: info, minimized: true } })
    adoptUser('u1')
    expect(useCallStore.getState().current).not.toBeNull()
    adoptUser('u2')
    expect(useCallStore.getState().current).toBeNull()
  })
})
