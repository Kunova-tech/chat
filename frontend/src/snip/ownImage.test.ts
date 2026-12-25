import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyImage, copyImageFrom } from './imageClipboard'
import { ownImageFromShell, ownImageWritten, takeOwnImage } from './ownImage'

// 自己放进剪贴板的图（复制图片、桌面版「发到聊天」）不算刚截的；过一会儿要恢复，不能把之后真的截图也挡掉

const png = new Blob(['png'], { type: 'image/png' })
/** 这时候来一次「剪贴板变了」，算不算自己放的 */
const isOwnImage = () => takeOwnImage()
let focused = true
const write = vi.fn(async (_items: unknown[]) => {})

beforeEach(() => {
  vi.useFakeTimers()
  focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  ownImageWritten(false)
  write.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
  vi.stubGlobal('ClipboardItem', class {
    data: Record<string, unknown>
    constructor(data: Record<string, unknown>) {
      this.data = data
    }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

/** 服务器给的原图（新的一份，Response 只能读一次） */
const original = () => new Response('png', { headers: { 'Content-Type': 'image/png' } })
/** 浏览器真的在等图：写到图准备好为止 */
const waitForPicture = async (items: unknown[]) => {
  await (items[0] as { data: Record<string, Promise<Blob>> }).data['image/png']
}

describe('自己写进剪贴板的图', () => {
  it('编辑器的「复制」：写的时候和写完一会儿算自己的，一秒后恢复', async () => {
    let finish = () => {}
    write.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    expect(isOwnImage()).toBe(false)
    const copying = copyImage(png)
    expect(isOwnImage()).toBe(true)
    finish()
    expect(await copying).toBe(true)
    expect(isOwnImage()).toBe(true)
    vi.advanceTimersByTime(999)
    expect(isOwnImage()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(isOwnImage()).toBe(false)
  })

  it('没写成：马上恢复', async () => {
    write.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    expect(await copyImage(png)).toBe(false)
    expect(isOwnImage()).toBe(false)
  })

  it('浏览器一直不回话：也不会一直挡着', () => {
    write.mockImplementation(() => new Promise<void>(() => {}))
    void copyImage(png)
    vi.advanceTimersByTime(10_000)
    expect(isOwnImage()).toBe(false)
  })

  it('聊天里「复制图片」：下载原图的时间不算，图到了开始写才算', async () => {
    let arrive: (res: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { arrive = resolve })))
    write.mockImplementation(waitForPicture)
    const copying = copyImageFrom('/api/files/f1')
    await vi.advanceTimersByTimeAsync(5000)
    expect(isOwnImage()).toBe(false)
    arrive(original())
    expect(await copying).toBe(true)
    expect(isOwnImage()).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(isOwnImage()).toBe(false)
  })

  it('浏览器没等图下载好就拒绝了：图后来到了也不挡', async () => {
    let arrive: (res: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { arrive = resolve })))
    write.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    expect(await copyImageFrom('/api/files/f1')).toBe(false)
    arrive(original())
    await vi.advanceTimersByTimeAsync(10)
    expect(isOwnImage()).toBe(false)
  })

  it('写完时已经切走了：通知等回来才到，过了很久也还是自己的；只算这一次', async () => {
    write.mockImplementation(async () => { focused = false })
    expect(await copyImage(png)).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(isOwnImage()).toBe(true)
    // 之后真的截图照样问
    expect(isOwnImage()).toBe(false)
  })

  it('写的时候通知已经来过，再切走：不再记着，回来后的截图照样问', async () => {
    write.mockImplementation(async () => {
      expect(isOwnImage()).toBe(true)
      focused = false
    })
    expect(await copyImage(png)).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(isOwnImage()).toBe(false)
  })

  it('桌面版外壳放的：多等一会儿（窗口提到前台才来通知），三秒后恢复', () => {
    ownImageFromShell()
    vi.advanceTimersByTime(2999)
    expect(isOwnImage()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(isOwnImage()).toBe(false)
  })
})
