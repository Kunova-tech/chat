import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyImageFrom } from './imageClipboard'

// 复制还没发出去的图：地址是 blob:，线上的安全规则（CSP）不让 fetch 读，只能当图片加载

const png = new Blob(['png'], { type: 'image/png' })
const write = vi.fn(async (_items: { data: Record<string, Promise<Blob>> }[]) => {})
const drawn = vi.fn()

beforeEach(() => {
  write.mockReset().mockImplementation(async ([item]) => void (await item.data['image/png']))
  drawn.mockReset()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
  vi.stubGlobal('ClipboardItem', class {
    data: Record<string, unknown>
    constructor(data: Record<string, unknown>) {
      this.data = data
    }
  })
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('refused by the content security policy'))))
  HTMLImageElement.prototype.decode = vi.fn(async () => {})
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(30)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(20)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: drawn } as unknown as null)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) {
    done(this.width === 30 && this.height === 20 ? png : null)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'clipboard')
  Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
})

describe('copying a picture', () => {
  it('one not sent yet goes through an <img>, whole size, without fetch', async () => {
    expect(await copyImageFrom('blob:http://localhost/1')).toBe(true)
    expect((drawn.mock.calls[0][0] as HTMLImageElement).src).toBe('blob:http://localhost/1')
    expect(await write.mock.calls[0][0][0].data['image/png']).toBe(png)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('one already sent is fetched; when that fails nothing is copied', async () => {
    expect(await copyImageFrom('/api/files/f1')).toBe(false)
    expect(fetch).toHaveBeenCalledWith('/api/files/f1', { credentials: 'same-origin' })
  })
})
