import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { repairStyles, RETRY_MS } from './styleRepair'

const css = () => new Response('body{}', { headers: { 'content-type': 'text/css; charset=utf-8' } })
const html = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })

describe('repairStyles', () => {
  const precache = { delete: vi.fn(async () => true), put: vi.fn(async () => {}) }
  const emoji = { delete: vi.fn(async () => true), put: vi.fn(async () => {}) }
  let link: HTMLLinkElement

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('caches', {
      keys: async () => ['chat-precache-v2-/', 'emoji'],
      open: async (name: string) => (name === 'emoji' ? emoji : precache),
    })
    link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/assets/index-abc.css'
    document.head.append(link)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.head.querySelectorAll('link').forEach((el) => el.remove())
  })

  it('leaves everything alone when the styles are there', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await repairStyles(() => true)
    expect(fetch).not.toHaveBeenCalled()
    expect(precache.delete).not.toHaveBeenCalled()
  })

  it('replaces a bad cached copy with a fresh one, without touching other caches', async () => {
    const fetch = vi.fn(async () => css())
    vi.stubGlobal('fetch', fetch)
    await repairStyles(() => false)
    expect(precache.delete).toHaveBeenCalledWith(link.href)
    expect(fetch).toHaveBeenCalledWith(link.href, expect.objectContaining({ cache: 'reload' }))
    expect(precache.put).toHaveBeenCalledTimes(1)
    expect(emoji.delete).not.toHaveBeenCalled()
    expect(link.isConnected).toBe(false)
    expect(document.querySelector('link')?.href).toBe(link.href)
  })

  it('tries again while the server still answers with a page instead of CSS', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => css()).mockImplementationOnce(async () => html())
    vi.stubGlobal('fetch', fetch)
    const done = repairStyles(() => false)
    await vi.advanceTimersByTimeAsync(RETRY_MS - 1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(precache.put).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(precache.put).toHaveBeenCalledTimes(1)
  })
})
