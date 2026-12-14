import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkForUpdateNow } from './appUpdate'

const page = (entry: string) => `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head></html>`

describe('check for updates now', () => {
  let script: HTMLScriptElement

  beforeEach(() => {
    // 现在页面用的入口脚本
    script = document.createElement('script')
    script.type = 'module'
    script.setAttribute('src', '/assets/index-old.js')
    document.head.append(script)
  })

  afterEach(() => {
    script.remove()
    vi.unstubAllGlobals()
  })

  it('saysLatestWhenTheServerServesTheSamePage', async () => {
    const fetch = vi.fn(async () => new Response(page('/assets/index-old.js')))
    vi.stubGlobal('fetch', fetch)
    const reload = vi.fn()
    expect(await checkForUpdateNow(reload)).toBe('latest')
    expect(reload).not.toHaveBeenCalled()
    // 绕开缓存：带随机参数、不用浏览器缓存
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/\?check=\d+$/), expect.objectContaining({ cache: 'no-store' }))
  })

  it('dropsTheOldCacheAndReloadsWhenANewVersionIsLive', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(page('/assets/index-new.js'))))
    const deleted: string[] = []
    vi.stubGlobal('caches', {
      keys: async () => ['workbox-precache-v2-https://chat/', 'emoji'],
      delete: async (name: string) => deleted.push(name) > 0,
    })
    const reload = vi.fn()
    expect(await checkForUpdateNow(reload)).toBe('updating')
    expect(reload).toHaveBeenCalledTimes(1)
    // 只删旧版本的预缓存，表情图片的缓存留着
    expect(deleted).toEqual(['workbox-precache-v2-https://chat/'])
  })

  it('failsWithoutReloadingWhenTheServerCannotBeReached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))))
    const reload = vi.fn()
    expect(await checkForUpdateNow(reload)).toBe('failed')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })))
    expect(await checkForUpdateNow(reload)).toBe('failed')
    expect(reload).not.toHaveBeenCalled()
  })
})
