import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// desktop 在模块加载时就定了：每个测试先放好假外壳再重新加载
async function open(shell?: object) {
  vi.resetModules()
  if (shell) Object.assign(window, { chatDesktop: shell })
  await (await import('../i18n')).default.changeLanguage('zh')
  const { useAppUpdate } = await import('../lib/appUpdate')
  const { useCallStore } = await import('../calls/callStore')
  const { UpdateCard } = await import('./UpdateCard')
  render(<UpdateCard />)
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  return { useAppUpdate, useCallStore }
}

const yml = 'version: 0.7.0\npath: Chat-Setup-0.7.0.exe\n'
const info = (version: string) => ({ getInfo: async () => ({ version, packaged: true }) })

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(yml, { headers: { 'content-type': 'text/yaml' } })))
})
afterEach(() => {
  delete (window as { chatDesktop?: unknown }).chatDesktop
  vi.unstubAllGlobals()
})

describe('UpdateCard', () => {
  it('restarts into the new version when the shell has it downloaded', async () => {
    const installUpdate = vi.fn()
    await open({ ...info('0.7.0'), getUpdate: async () => ({ version: '0.8.0' }), onUpdateReady: () => () => undefined, installUpdate })
    expect(screen.getByRole('status')).toHaveTextContent('新版 0.8.0 已准备好')
    fireEvent.click(screen.getByRole('button', { name: '重启并更新' }))
    expect(installUpdate).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '稍后' })).toBeNull()
  })

  it('shows up when the download finishes while the page is open, and stays away after 稍后', async () => {
    let tell: (u: { version: string }) => void = () => undefined
    await open({ ...info('0.7.0'), getUpdate: async () => null, onUpdateReady: (cb: typeof tell) => ((tell = cb), () => undefined) })
    expect(screen.queryByRole('status')).toBeNull()
    act(() => tell({ version: '0.8.0' }))
    fireEvent.click(screen.getByRole('button', { name: '稍后' }))
    act(() => tell({ version: '0.8.0' }))
    expect(screen.queryByRole('status')).toBeNull()
    act(() => tell({ version: '0.8.1' }))
    expect(screen.getByRole('status')).toHaveTextContent('0.8.1')
  })

  it('points older Windows shells to the tray, without an installer to download', async () => {
    await open(info('0.6.2'))
    expect(screen.getByRole('status')).toHaveTextContent('点「重启并更新」')
    expect(screen.queryByRole('link')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '知道了' }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('offers the installer on Mac, which cannot update itself', async () => {
    const manifest = JSON.stringify({ version: '0.7.0', path: 'Chat-0.7.0-mac.dmg' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(manifest, { headers: { 'content-type': 'application/json' } })))
    await open({ ...info('0.6.2'), platform: 'mac' })
    const link = screen.getByRole('link', { name: '下载新版' })
    expect(link).toHaveAttribute('href', '/desktop/mac/Chat-0.7.0-mac.dmg')
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    expect(screen.getByRole('status')).toHaveTextContent('拖进「应用程序」')
  })

  it('says nothing when the shell is already the latest', async () => {
    await open(info('0.7.0'))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the small update on the web, and hides during a call', async () => {
    const { useAppUpdate, useCallStore } = await open()
    expect(fetch).not.toHaveBeenCalled()
    act(() => useAppUpdate.setState({ ready: true }))
    expect(screen.getByRole('status')).toHaveTextContent('界面有小更新')
    act(() => useCallStore.setState({ accepting: 'call' } as never))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
