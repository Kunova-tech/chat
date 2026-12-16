import { act, fireEvent, render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { useAppUpdate } from './appUpdate'
import { lazyPanel } from './lazyPanel'

function Panel({ onClose }: { onClose: () => void }) {
  return <button onClick={onClose}>panel</button>
}

describe('lazyPanel', () => {
  beforeEach(() => {
    useAppUpdate.setState({ ready: false })
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true
    }
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false
    }
  })

  it('新版本上线后旧文件下载不到：不崩页面，提示刷新；关掉后下次再试下载', async () => {
    const load = vi.fn<() => Promise<typeof Panel>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: /assets/ImageEditor-old.js'))
      .mockResolvedValueOnce(Panel)
    const Lazy = lazyPanel(load)
    const onClose = vi.fn()
    const { unmount } = render(<Suspense fallback={null}><Lazy onClose={onClose} /></Suspense>)

    expect(await screen.findByRole('button', { name: /刷新|Refresh/ })).toBeTruthy()
    expect(useAppUpdate.getState().ready).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /关闭|Close/ }))
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount()

    await act(async () => {
      render(<Suspense fallback={null}><Lazy onClose={onClose} /></Suspense>)
    })
    expect(await screen.findByRole('button', { name: 'panel' })).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
