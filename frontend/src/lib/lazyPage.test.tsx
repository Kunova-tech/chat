import { fireEvent, render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { useAppUpdate } from './appUpdate'
import { lazyPage } from './lazyPage'

function Page() {
  return <h1>admin</h1>
}

describe('lazyPage', () => {
  beforeEach(() => {
    useAppUpdate.setState({ ready: false })
  })

  it('整页下载不到（新版本上线、正好在换版本）：不崩窗口，页面里提示刷新；点「再试一次」重新下载', async () => {
    const load = vi.fn<() => Promise<typeof Page>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: /assets/AdminPage-old.js'))
      .mockResolvedValueOnce(Page)
    const Lazy = lazyPage(load)
    render(<Suspense fallback={null}><Lazy /></Suspense>)

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^(刷新|Refresh)$/ })).toBeTruthy()
    expect(useAppUpdate.getState().ready).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /再试一次|Try again/ }))
    expect(await screen.findByRole('heading', { name: 'admin' })).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(2)
  })
})
