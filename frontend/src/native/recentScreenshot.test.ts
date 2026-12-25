import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge, GalleryItem } from './bridge'
import { recentScreenshot, screenshotTime } from './recentScreenshot'

// 安卓 App：在相册最新的几项里认出刚截的图

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', async (original) => ({
  ...(await original<typeof import('./bridge')>()),
  get native() {
    return shell.current
  },
}))

const NOW = new Date(2026, 11, 25, 15, 46, 0)
const TWO_MINUTES = 2 * 60_000

const item = (id: string, name: string, kind: GalleryItem['kind'] = 'image'): GalleryItem => ({
  id, kind, name, type: kind === 'video' ? 'video/mp4' : 'image/jpeg', size: 3, width: 1080, height: 2400,
})

function app(items: GalleryItem[], access: 'full' | 'partial' | 'denied' = 'full') {
  const bridge = {
    galleryAccess: vi.fn(async () => ({ access, blocked: false })),
    requestGalleryAccess: vi.fn(async () => ({ access: 'full' as const, blocked: false })),
    listGallery: vi.fn(async () => ({ items, more: false })),
  }
  shell.current = bridge
  return bridge
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  shell.current = undefined
})

describe('截图的文件名', () => {
  it.each([
    'Screenshot_20261225_154512_Chrome.jpg',
    'Screenshot_20261225-154512.png',
    'Screenshot_2026-12-25-15-45-12-123_com.app.jpg',
    'Screenshot_20261225154512.jpg',
    'screenshot_20261225_154512_com.huawei.android.launcher.jpg',
    'Screen_Shot_20261225_154512.png',
    'ScreenShot_20261225_154512.png',
    '截屏_20261225_154512.jpg',
    '截图20261225154512.png',
  ])('%s：是 15:45:12 截的', (name) => {
    expect(screenshotTime(name)).toBe(new Date(2026, 11, 25, 15, 45, 12).getTime())
  })

  it.each([
    'IMG_20261225_154512.jpg',
    'VID_20261225_154512.mp4',
    'My Screenshot_20261225_154512.jpg',
    'Screenshot_20261225.jpg',
    'Screenshot_1766648712.png',
    'Screenshot_20261325_154512.jpg',
    'Screenshot_20261225_256199.jpg',
    'Screenshot.png',
  ])('%s：不算', (name) => {
    expect(screenshotTime(name)).toBeNull()
  })
})

describe('相册里刚截的图', () => {
  it('两分钟以内截的给出来，带着截的时间', async () => {
    const bridge = app([item('i9', 'Screenshot_20261225_154512_Chrome.jpg'), item('i8', 'IMG_20261225_154400.jpg')])
    const found = await recentScreenshot(TWO_MINUTES)
    expect(found?.item.id).toBe('i9')
    expect(found?.at).toBe(new Date(2026, 11, 25, 15, 45, 12).getTime())
    expect(bridge.listGallery).toHaveBeenCalledWith({ offset: 0, limit: 8 })
  })

  it('最新的是刚录的视频、刚拍的照片：接着往后找到截图', async () => {
    app([
      item('v3', 'Screenshot_20261225_154550.mp4', 'video'),
      item('i2', 'IMG_20261225_154540.jpg'),
      item('i1', 'Screenshot_20261225_154512.jpg'),
    ])
    expect((await recentScreenshot(TWO_MINUTES))?.item.id).toBe('i1')
  })

  it('超过两分钟的、时间在后面的都不算', async () => {
    app([item('i1', 'Screenshot_20261225_154359.jpg')])
    expect(await recentScreenshot(TWO_MINUTES)).toBeNull()
    app([item('i2', 'Screenshot_20261225_154601.jpg')])
    expect(await recentScreenshot(TWO_MINUTES)).toBeNull()
  })

  it.each(['partial', 'denied'] as const)('相册权限是 %s：不看，也不去要权限', async (access) => {
    const bridge = app([item('i1', 'Screenshot_20261225_154512.jpg')], access)
    expect(await recentScreenshot(TWO_MINUTES)).toBeNull()
    expect(bridge.listGallery).not.toHaveBeenCalled()
    expect(bridge.requestGalleryAccess).not.toHaveBeenCalled()
  })

  it('外壳出错、旧外壳没有相册接口：当没有', async () => {
    app([]).listGallery.mockRejectedValue(new Error('gone'))
    expect(await recentScreenshot(TWO_MINUTES)).toBeNull()
    shell.current = {}
    expect(await recentScreenshot(TWO_MINUTES)).toBeNull()
  })
})
