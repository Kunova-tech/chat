import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { appVersion } from '../lib/version'
import { stubViewport } from '../test/media'
import { AboutSettings } from './AboutSettings'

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
      vi.fn(async (url: string) =>
        String(url).endsWith('/api/releases')
          ? new Response(JSON.stringify([{ id: 'r1', version: '1.2.0', publishedAt: '2026-12-28T00:00:00Z', items: [] }]))
          : new Response(LATEST, { status: 200, headers: { 'content-type': 'text/yaml' } }),
      ),
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AboutSettings />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByText(appVersion.commit)).toBeInTheDocument()
    // 版本号是最近发布的那一版，点了看更新内容
    expect(await screen.findByRole('link', { name: '1.2.0 · 看更新内容' })).toHaveAttribute('href', '/activity/updates')
    expect(screen.getByRole('button', { name: '检查更新' })).toBeInTheDocument()
    // 下载 Windows 版在「关于」里，不在通知设置里
    expect(await screen.findByText('Windows 桌面版')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /下载 Windows 版/ })).toHaveAttribute('href', '/desktop/Chat-Setup-0.1.10.exe')
  })
})
