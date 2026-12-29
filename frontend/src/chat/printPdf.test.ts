import { afterEach, expect, test, vi } from 'vitest'

const shell = vi.hoisted(() => ({ app: false, desktop: false }))
vi.mock('../native/bridge', () => ({ get isNativeApp() { return shell.app } }))
vi.mock('../desktop/bridge', () => ({ get isDesktopApp() { return shell.desktop } }))
const { printMode } = await import('./printPdf')

const browser = (chromium: boolean, viewer = true) => {
  vi.stubGlobal('navigator', { ...(chromium ? { userAgentData: {} } : {}), pdfViewerEnabled: viewer })
}
afterEach(() => {
  shell.app = shell.desktop = false
  vi.unstubAllGlobals()
})

test('Chrome and Edge on a computer print the PDF themselves; everything else gets drawn pages', () => {
  browser(true)
  expect(printMode(false)).toBe('viewer')
  expect(printMode(true)).toBe('pages')
  shell.desktop = true
  expect(printMode(false)).toBe('pages')
  shell.desktop = false
  // 在浏览器里设了「PDF 一律下载」，或者是 Safari、Firefox
  browser(true, false)
  expect(printMode(false)).toBe('pages')
  browser(false)
  expect(printMode(false)).toBe('pages')
})

test('the Android app cannot print, so the PDF is saved', () => {
  browser(true)
  shell.app = true
  expect(printMode(true)).toBe('download')
})
