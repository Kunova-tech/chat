import { afterEach, describe, expect, it, vi } from 'vitest'
import { iconFor } from './notifyIcon'

// 每个用例用不同的地址，缓存不会串
const jpeg = () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { headers: { 'Content-Type': 'image/jpeg' } })

afterEach(() => vi.unstubAllGlobals())

describe('iconFor', () => {
  it('turns the photo into a jpeg data url, fetched with the login cookie', async () => {
    const fetchMock = vi.fn(async () => jpeg())
    vi.stubGlobal('fetch', fetchMock)
    const icon = await iconFor('/api/users/u1/avatar/1')
    expect(icon).toBe('data:image/jpeg;base64,/9j/4AECAw==')
    expect(fetchMock).toHaveBeenCalledWith('/api/users/u1/avatar/1', expect.objectContaining({ credentials: 'include' }))
  })

  it('fetches the same address only once', async () => {
    const fetchMock = vi.fn(async () => jpeg())
    vi.stubGlobal('fetch', fetchMock)
    const first = await iconFor('/api/users/u2/avatar/1')
    const second = await iconFor('/api/users/u2/avatar/1')
    expect(second).toBe(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives undefined when the fetch fails, and tries again next time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))))
    expect(await iconFor('/api/users/u3/avatar/1')).toBeUndefined()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    expect(await iconFor('/api/users/u3/avatar/1')).toBeUndefined()
    vi.stubGlobal('fetch', vi.fn(async () => jpeg()))
    expect(await iconFor('/api/users/u3/avatar/1')).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('gives undefined without a photo, or for another site', async () => {
    const fetchMock = vi.fn(async () => jpeg())
    vi.stubGlobal('fetch', fetchMock)
    expect(await iconFor(null)).toBeUndefined()
    expect(await iconFor('https://evil.example.com/a.jpg')).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not accept something that is not a jpeg', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } })))
    expect(await iconFor('/api/users/u4/avatar/1')).toBeUndefined()
  })

  it('keeps at most 50 photos', async () => {
    const fetchMock = vi.fn(async () => jpeg())
    vi.stubGlobal('fetch', fetchMock)
    for (let i = 0; i < 51; i++) await iconFor(`/api/users/many${i}/avatar/1`)
    expect(fetchMock).toHaveBeenCalledTimes(51)
    await iconFor('/api/users/many50/avatar/1') // 最近的还在
    expect(fetchMock).toHaveBeenCalledTimes(51)
    await iconFor('/api/users/many0/avatar/1') // 最早的被挤掉了，要重新拿
    expect(fetchMock).toHaveBeenCalledTimes(52)
  })
})
