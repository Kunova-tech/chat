import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** 假的桌面外壳：开机自启开着；newShell 是 0.2.0 起能选「开机时在后台运行」的外壳 */
function fakeShell(newShell: boolean) {
  return {
    setUnreadCount: vi.fn(),
    notify: vi.fn(),
    onNavigate: () => () => undefined,
    getAutostart: async () => true,
    setAutostart: vi.fn(async (on: boolean) => on),
    getInfo: async () => ({ version: '0.2.0', packaged: true }),
    ...(newShell
      ? { getStartInBackground: async () => false, setStartInBackground: vi.fn(async (on: boolean) => on) }
      : {}),
  }
}

// 桌面版的桥在模块加载时读取（desktop/bridge.ts）：先放好假的桥，再重新加载
async function renderWith(bridge: Record<string, unknown>) {
  vi.stubGlobal('chatDesktop', bridge)
  vi.resetModules()
  const i18n = (await import('../i18n')).default
  await i18n.changeLanguage('zh')
  const { DesktopSettings } = await import('./DesktopSettings')
  render(<DesktopSettings />)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('starting with Windows, like Teams', () => {
  it('opens the window by default; can switch to starting in the tray only', async () => {
    const bridge = fakeShell(true)
    await renderWith(bridge)

    expect(await screen.findByText(/登录 Windows 后自动打开 Chat/)).toBeInTheDocument()
    const background = await screen.findByRole('switch', { name: /开机时在后台运行/ })
    expect(background).not.toBeChecked()

    fireEvent.click(background)

    await waitFor(() => expect(bridge.setStartInBackground).toHaveBeenCalledWith(true))
    expect(background).toBeChecked()
  })

  it('no background switch while starting with Windows is off', async () => {
    const bridge = { ...fakeShell(true), getAutostart: async () => false }
    await renderWith(bridge)

    await screen.findByRole('switch', { name: /开机自动启动/ })
    expect(screen.queryByRole('switch', { name: /开机时在后台运行/ })).toBeNull()
  })

  it('an older shell (always starts in the tray) shows no new switch and keeps the old hint', async () => {
    await renderWith(fakeShell(false))

    expect(await screen.findByText(/登录 Windows 后自动在托盘里运行/)).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /开机时在后台运行/ })).toBeNull()
  })
})
