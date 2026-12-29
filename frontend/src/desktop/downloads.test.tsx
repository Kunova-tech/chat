import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import type { DesktopDownload } from './bridge'

const record = (over: Partial<DesktopDownload> = {}): DesktopDownload => ({
  id: 'd1', url: '/api/files/a1?download=true', name: 'menu.zip', size: 200 * 1024 * 1024, received: 50 * 1024 * 1024,
  state: 'active', at: Date.now(), missing: false, ...over,
})

// 桥在模块加载时读，先放好假的再加载
async function setup() {
  let push: (list: DesktopDownload[]) => void = () => {}
  const bridge = {
    getDownloads: vi.fn(async () => [] as DesktopDownload[]),
    onDownloads: vi.fn((cb: typeof push) => {
      push = cb
      return () => {}
    }),
    cancelDownload: vi.fn(), retryDownload: vi.fn(), showDownload: vi.fn(), clearDownloads: vi.fn(), openDownloadsFolder: vi.fn(),
  }
  vi.stubGlobal('chatDesktop', bridge)
  vi.resetModules()
  await (await import('../i18n')).default.changeLanguage('zh')
  const { useDownloadsSync } = await import('./downloads')
  const { DownloadsButton } = await import('./DownloadsButton')
  const { AttachmentList } = await import('../chat/Attachments')
  const { render: renderFresh } = await import('@testing-library/react')
  const zip = { id: 'a1', fileName: 'menu.zip', mimeType: 'application/zip', size: 200 * 1024 * 1024, image: false } as unknown as Attachment
  function Page() {
    useDownloadsSync('u1')
    return (
      <>
        <DownloadsButton place="titlebar" />
        <AttachmentList attachments={[zip]} />
      </>
    )
  }
  await act(async () => void renderFresh(<Page />))
  return { bridge, push: (list: DesktopDownload[]) => act(() => push(list)) }
}

describe('desktop downloads', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows progress on the button and the card, and cancels', async () => {
    const { bridge, push } = await setup()
    expect(bridge.getDownloads).toHaveBeenCalledWith('u1')
    expect(screen.getByRole('link', { name: /menu.zip/ })).toHaveAttribute('href', '/api/files/a1?download=true')
    push([record()])
    expect(screen.getByRole('button', { name: '下载，已下 25%' })).toBeInTheDocument()
    expect(screen.getByText('50 MB / 200 MB')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: '取消下载 menu.zip' })[0])
    expect(bridge.cancelDownload).toHaveBeenCalledWith('d1')
  })

  it('marks the finished file and opens its folder from the card and the list', async () => {
    const { bridge, push } = await setup()
    push([record({ state: 'done', received: 200 * 1024 * 1024 })])
    expect(screen.getByText('已下载')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '在文件夹中显示 menu.zip' }))
    expect(bridge.showDownload).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '下载' }))
    expect(screen.getByRole('button', { name: '下载' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getAllByRole('button', { name: '在文件夹中显示 menu.zip' })[1])
    expect(bridge.showDownload).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: '清空记录' }))
    expect(bridge.clearDownloads).toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('pops up by itself without taking the cursor, and goes away after a while', async () => {
    const { push } = await setup()
    vi.useFakeTimers()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    push([record()])
    const panel = screen.getByRole('dialog', { name: '下载' })
    expect(panel).not.toHaveFocus()
    act(() => vi.advanceTimersByTime(4000))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1500))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // 只是又下了一点，不跳；下完再跳一次
    push([record({ received: 60 * 1024 * 1024 })])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    push([record({ state: 'done' })])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // 窗口不在前台时等着
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    act(() => vi.advanceTimersByTime(20_000))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('stays open when opened by hand', async () => {
    const { push } = await setup()
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '下载' }))
    push([record()])
    act(() => vi.advanceTimersByTime(20_000))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('offers to try again after a failure or when the file is gone', async () => {
    const { bridge, push } = await setup()
    push([record({ state: 'failed' })])
    expect(screen.getByText('没下完')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '下载 menu.zip' }))
    expect(bridge.retryDownload).toHaveBeenCalledWith('d1')
    push([record({ state: 'done', missing: true })])
    fireEvent.click(screen.getByRole('button', { name: '下载' }))
    expect(screen.getByText('文件已删除或移走')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新下载' }))
    expect(bridge.retryDownload).toHaveBeenCalledTimes(2)
  })
})
