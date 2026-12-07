import { screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { stubViewport } from '../../test/media'

// 桌面版窗口最窄 720px，比手机断点（760px）还窄：桌面版永远不换成手机外框，保持竖栏

afterEach(() => vi.unstubAllGlobals())

it('desktopAppNeverGetsTheMobileShell', async () => {
  vi.stubGlobal('chatDesktop', {
    setUnreadCount: vi.fn(),
    notify: vi.fn(),
    onNavigate: vi.fn(() => () => {}),
    getAutostart: vi.fn(async () => true),
    setAutostart: vi.fn(async () => true),
    getInfo: vi.fn(async () => ({ version: '0.1.0', packaged: false })),
    setTitleBarTheme: vi.fn(),
  })
  stubViewport(true)
  // 桌面版的桥在模块加载时读取，先放好桥再重新加载路由
  vi.resetModules()
  const i18n = (await import('../../i18n')).default
  await i18n.changeLanguage('zh')
  const { renderAt } = await import('../../test/render')
  renderAt('/chat', (url) => {
    if (url === '/api/me') {
      return { status: 200, body: { id: 'u1', email: 'a@example.com', displayName: 'Ana', policyAccepted: true, theme: 'dark' } }
    }
    if (url === '/api/teams') return { status: 200, body: [] }
    if (url === '/api/chats') return { status: 200, body: [] }
    if (url === '/api/presence/status') return { status: 200, body: {} }
    if (url === '/api/privacy/policy') return { status: 200, body: { version: '2026-12-05.2' } }
    return { status: 404, body: { code: 'unknown' } }
  })
  expect(await screen.findByRole('navigation', { name: '聊天和团队' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
})
