import { describe, expect, it } from 'vitest'
import { formatSize, MAX_FILE_BYTES, MAX_VIDEO_BYTES, maxBytesFor } from './files'

describe('formatSize', () => {
  it('uses the largest unit that keeps the number readable', () => {
    expect(formatSize(512, 'en')).toBe('512 B')
    expect(formatSize(1536, 'en')).toBe('1.5 KB')
    expect(formatSize(25 * 1024 * 1024, 'en')).toBe('25 MB')
    expect(formatSize(150 * 1024 * 1024, 'en')).toBe('150 MB')
  })
})

describe('maxBytesFor', () => {
  it('只有后端认得出文件头的视频放宽到 100 MB：avi、wmv 后端当普通文件，还是 25 MB', () => {
    for (const type of ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/3gpp', 'video/webm;codecs=vp9']) {
      expect(maxBytesFor({ type })).toBe(MAX_VIDEO_BYTES)
    }
    for (const type of ['video/x-msvideo', 'video/x-ms-wmv', 'image/png', '']) {
      expect(maxBytesFor({ type })).toBe(MAX_FILE_BYTES)
    }
  })
})

describe('uploadFile', () => {
  it('两个文件同时上传、还没有 CSRF 令牌时只要一次令牌：同时要两次，后到的会把前一个的令牌换掉，第一个上传被拒（403）', async () => {
    const { vi } = await import('vitest')
    const { uploadFile } = await import('./files')
    document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
    let n = 0
    const fetchMock = vi.fn(async () => {
      n += 1
      const token = `t${n}`
      // 等一下再回：两个请求都已经发出去了
      await new Promise((r) => setTimeout(r, 5))
      document.cookie = `XSRF-TOKEN=${token}`
      return new Response(null, { status: 204 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const sent: (string | null)[] = []
    class FakeXhr {
      status = 200
      responseText = '{"id":"a1"}'
      upload = { onprogress: null }
      withCredentials = false
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      private header: string | null = null
      open() {}
      setRequestHeader(_name: string, value: string) {
        this.header = value
      }
      send() {
        sent.push(this.header)
        setTimeout(() => this.onload?.(), 0)
      }
      abort() {}
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    await Promise.all([uploadFile('c1', file, () => undefined), uploadFile('c1', file, () => undefined)])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sent).toEqual(['t1', 't1'])
    vi.unstubAllGlobals()
  })
})
