import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { appVersion } from '../lib/version'
import { stubViewport } from '../test/media'
import { AboutPage } from './AboutPage'

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const LATEST = 'version: 0.1.10\npath: Chat-Setup-0.1.10.exe\nfiles:\n  - url: Chat-Setup-0.1.10.exe\n    size: 121634816\n'

beforeEach(async () => {
  await i18n.changeLanguage('zh')
  stubViewport(false)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('about page', () => {
  it('showsTheVersionAndTheWindowsDownloadOnWindows', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WINDOWS)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(LATEST, { status: 200, headers: { 'content-type': 'text/yaml' } })),
    )
    render(
      <MemoryRouter>
        <AboutPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: '关于', level: 1 })).toBeInTheDocument()
    expect(screen.getByText(appVersion.commit)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回' })).toBeInTheDocument()
    // 下载 Windows 版在「关于」里，不在通知设置里
    expect(await screen.findByText('Windows 桌面版')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /下载 Windows 版/ })).toHaveAttribute('href', '/desktop/Chat-Setup-0.1.10.exe')
  })
})
