import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', () => ({
  get native() {
    return shell.current
  },
}))

const { AndroidDownloadCard, DownloadAppLink } = await import('./DownloadAppLink')
const { resetAndroidDownloadForTests } = await import('./androidDownload')
const { resetIphoneInstallForTests } = await import('./iphoneInstall')

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const MANIFEST = { version: '0.2.0', versionCode: 200, minVersionCode: 100, url: '/android/Chat-0.2.0.apk', sha256: 'a'.repeat(64) }

function serve(status: number, body: unknown = MANIFEST) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function userAgent(ua: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
}

beforeEach(() => {
  resetAndroidDownloadForTests()
  resetIphoneInstallForTests()
})

afterEach(() => {
  shell.current = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('下载安卓 App 的入口', () => {
  it('安卓手机浏览器里、服务器上有安装包时显示，链接到清单里的地址', async () => {
    userAgent(ANDROID)
    const fetchMock = serve(200)
    render(<DownloadAppLink />)
    const link = await screen.findByRole('link', { name: /Download the Android app/ })
    expect(link).toHaveAttribute('href', '/android/Chat-0.2.0.apk')
    expect(screen.getByText(/0\.2\.0/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/android/latest.json', expect.objectContaining({ cache: 'no-cache' }))
  })

  it('已经在 App 里不显示', async () => {
    userAgent(`${ANDROID} ChatApp/0.1.0`)
    shell.current = { getInfo: vi.fn() }
    const fetchMock = serve(200)
    const { container } = render(<DownloadAppLink />)
    await tick()
    expect(container).toBeEmptyDOMElement()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('电脑浏览器里（登录页）也显示，小字说下载后传到手机', async () => {
    userAgent(DESKTOP)
    serve(200)
    render(<DownloadAppLink />)
    const link = await screen.findByRole('link', { name: /Download the Android app/ })
    expect(link).toHaveAttribute('href', '/android/Chat-0.2.0.apk')
    expect(screen.getByText(/send it to your Android phone/)).toBeInTheDocument()
  })

  it('iPhone 上不给安卓安装包；TestFlight 上还没有 App 时什么都不显示', async () => {
    userAgent(IPHONE)
    const fetchMock = serve(404)
    const { container } = render(<DownloadAppLink />)
    await tick()
    expect(container).toBeEmptyDOMElement()
    expect(fetchMock).not.toHaveBeenCalledWith('/android/latest.json', expect.anything())
  })

  it('iPhone 上有 TestFlight 链接时显示「安装 iPhone App」', async () => {
    userAgent(IPHONE)
    const fetchMock = serve(200, { version: '0.12.0', testflightUrl: 'https://testflight.apple.com/join/AbC123' })
    render(<DownloadAppLink />)
    expect(await screen.findByRole('link', { name: /Install the iPhone app/ })).toHaveAttribute(
      'href',
      'https://testflight.apple.com/join/AbC123',
    )
    expect(fetchMock).toHaveBeenCalledWith('/ios/latest.json', expect.objectContaining({ cache: 'no-cache' }))
  })

  it('「关于」里的卡片写出完整的下载地址', async () => {
    userAgent(DESKTOP)
    serve(200)
    render(<AndroidDownloadCard />)
    expect(await screen.findByRole('link', { name: /Download the Android app/ })).toHaveAttribute('href', '/android/Chat-0.2.0.apk')
    expect(screen.getByText(`${window.location.origin}/android/Chat-0.2.0.apk`)).toBeInTheDocument()
  })

  it('「更多」页（手机的一行）在电脑上不显示', async () => {
    userAgent(DESKTOP)
    const fetchMock = serve(200)
    const { container } = render(<DownloadAppLink variant="row" />)
    await tick()
    expect(container).toBeEmptyDOMElement()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('服务器上还没放安装包（404）不显示', async () => {
    userAgent(ANDROID)
    serve(404, { error: 'not found' })
    const { container } = render(<DownloadAppLink />)
    await tick()
    await tick()
    expect(container).toBeEmptyDOMElement()
  })

  it('清单里的地址不是自己网站的不显示', async () => {
    userAgent(ANDROID)
    serve(200, { ...MANIFEST, url: 'https://evil.example/x.apk' })
    const { container } = render(<DownloadAppLink />)
    await tick()
    await tick()
    expect(container).toBeEmptyDOMElement()
  })

  it('「更多」页里是一行', async () => {
    userAgent(ANDROID)
    serve(200)
    render(<DownloadAppLink variant="row" />)
    const link = await screen.findByRole('link', { name: /Download the Android app/ })
    expect(link).toHaveClass('me-row')
  })
})
