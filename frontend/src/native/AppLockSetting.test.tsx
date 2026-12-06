import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

const shell: { current: Partial<ChatNativeBridge> | undefined } = { current: undefined }
vi.mock('./bridge', () => ({
  LOCK_AFTER_CHOICES: [0, 60, 300, 900],
  get native() {
    return shell.current
  },
}))

const { AppLockSetting } = await import('./AppLockSetting')

afterEach(() => {
  shell.current = undefined
})

type Lock = { enabled: boolean; afterSeconds: 0 | 60 | 300 | 900 }
function fakeShell(start: Lock & { available: boolean }, allow = true) {
  let current: Lock = { enabled: start.enabled, afterSeconds: start.afterSeconds }
  const setLockSettings = vi.fn(async (next: Lock) => {
    // 外壳：从关到开要先验证，没通过就不改
    if (next.enabled && !current.enabled && !allow) return current
    current = next
    return current
  })
  shell.current = { getLockSettings: async () => ({ ...current, available: start.available }), setLockSettings }
  return setLockSettings
}

describe('打开 App 时验证身份', () => {
  it('浏览器里不显示', () => {
    const { container } = render(<AppLockSetting />)
    expect(container).toBeEmptyDOMElement()
  })

  it('旧外壳没有这个功能：不显示', () => {
    shell.current = {}
    const { container } = render(<AppLockSetting />)
    expect(container).toBeEmptyDOMElement()
  })

  it('App 里：开关和四个时间，默认 1 分钟；打开后可以换时间', async () => {
    const set = fakeShell({ enabled: false, afterSeconds: 60, available: true })
    render(<AppLockSetting />)
    const toggle = await screen.findByRole('switch', { name: /Require unlock/ })
    expect(toggle).not.toBeChecked()
    expect(screen.queryByRole('radio')).toBeNull()

    fireEvent.click(toggle)
    expect(await screen.findByRole('radio', { name: 'After 1 minute' })).toBeChecked()
    expect(screen.getAllByRole('radio')).toHaveLength(4)
    expect(set).toHaveBeenLastCalledWith({ enabled: true, afterSeconds: 60 })

    fireEvent.click(screen.getByRole('radio', { name: 'Immediately' }))
    await vi.waitFor(() => expect(set).toHaveBeenLastCalledWith({ enabled: true, afterSeconds: 0 }))
    expect(await screen.findByRole('radio', { name: 'Immediately' })).toBeChecked()
  })

  it('验证没通过：开关还是关着', async () => {
    fakeShell({ enabled: false, afterSeconds: 60, available: true }, false)
    render(<AppLockSetting />)
    const toggle = await screen.findByRole('switch', { name: /Require unlock/ })
    fireEvent.click(toggle)
    await vi.waitFor(() => expect(toggle).not.toBeChecked())
  })

  it('手机没设锁屏：开关不能点，说明原因', async () => {
    fakeShell({ enabled: false, afterSeconds: 60, available: false })
    render(<AppLockSetting />)
    expect(await screen.findByRole('switch', { name: /Require unlock/ })).toBeDisabled()
    expect(screen.getByText(/doesn’t have a screen lock/)).toBeInTheDocument()
  })
})
