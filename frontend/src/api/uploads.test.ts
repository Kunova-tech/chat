import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { uploadToDrive } from './drive'
import { uploadFile } from './files'
import { FIRST_CHUNK, MAX_CHUNK, sendInParts, uploadTiming } from './uploads'

const MB = 1024 * 1024

/** 不真的分配几百 MB：只有 size 和 slice */
const bigFile = (size: number, name = 'KH总结1.0.mp4') => {
  const make = (n: number): Blob => ({ size: n, slice: (a: number, b: number) => make(Math.min(b, n) - a) }) as unknown as Blob
  return Object.assign(make(size), { name, type: 'video/mp4' }) as unknown as File
}

interface Put {
  url: string
  size: number
}

/**
 * 假的后端：fetch 管开始、查进度、取消、传完；XMLHttpRequest 管一块块的 PUT。
 * failAt 里的 offset 第一次传时断网（但 lostReply 里的其实收到了，只是回应丢了）
 */
function fakeServer(options: { failAt?: number[]; lostReply?: number[]; slow?: boolean } = {}) {
  let received = 0
  const puts: Put[] = []
  const calls: string[] = []
  const failed = new Set<number>()
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url}`)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (method === 'POST' && url === '/api/uploads') {
      const { size } = JSON.parse(String(init?.body))
      return json({ id: 'u1', size, received: 0 }, 201)
    }
    if (method === 'GET' && url === '/api/uploads/u1') return json({ id: 'u1', size: 0, received })
    if (method === 'DELETE') return new Response(null, { status: 204 })
    if (method === 'POST' && url.includes('uploadId=u1')) return json({ id: 'a1', fileName: 'KH总结1.0.mp4' }, 201)
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetchMock)
  class FakeXhr {
    url = ''
    timeout = 0
    status = 0
    responseText = ''
    upload: { onprogress?: (e: { loaded: number }) => void } = {}
    onload?: () => void
    onerror?: () => void
    onabort?: () => void
    ontimeout?: () => void
    onloadend?: () => void
    open(_method: string, url: string) {
      this.url = url
    }
    setRequestHeader() {}
    send(body: Blob) {
      const offset = Number(new URL(this.url, 'http://x').searchParams.get('offset'))
      puts.push({ url: this.url, size: body.size })
      setTimeout(() => {
        if (options.failAt?.includes(offset) && !failed.has(offset)) {
          failed.add(offset)
          if (options.lostReply?.includes(offset)) received = offset + body.size
          this.onerror?.()
          this.onloadend?.()
          return
        }
        if (offset !== received) {
          this.status = 409
          this.responseText = JSON.stringify({ code: 'upload_offset' })
        } else {
          received += body.size
          this.upload.onprogress?.({ loaded: body.size })
          this.status = 200
          this.responseText = JSON.stringify({ id: 'u1', received })
        }
        this.onload?.()
        this.onloadend?.()
      }, 0)
    }
    abort() {
      this.onabort?.()
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  return { puts, calls }
}

describe('sendInParts', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=t1'
    vi.spyOn(uploadTiming, 'wait').mockResolvedValue()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('传得快时一块比一块大（最多 16 MB），按顺序接着传，进度到 1', async () => {
    const { puts } = fakeServer()
    const progress: number[] = []
    const id = await sendInParts(bigFile(60 * MB), (f) => progress.push(f))
    expect(id).toBe('u1')
    expect(puts.map((p) => p.size)).toEqual([FIRST_CHUNK, 8 * MB, MAX_CHUNK, MAX_CHUNK, 60 * MB - 44 * MB])
    expect(puts.map((p) => new URL(p.url, 'http://x').searchParams.get('offset'))).toEqual(
      ['0', String(4 * MB), String(12 * MB), String(28 * MB), String(44 * MB)])
    expect(progress.at(-1)).toBe(1)
  })

  it('断网了等一下，问后端收到哪了再接着传（那一块其实收到了就不重传）', async () => {
    const { puts, calls } = fakeServer({ failAt: [4 * MB], lostReply: [4 * MB] })
    await sendInParts(bigFile(20 * MB), () => undefined)
    expect(calls).toContain('GET /api/uploads/u1')
    const offsets = puts.map((p) => Number(new URL(p.url, 'http://x').searchParams.get('offset')))
    // 第二块（4–12 MB）断了：后端说其实收到了，下一块从 12 MB 开始，不重传
    expect(offsets.slice(0, 3)).toEqual([0, 4 * MB, 12 * MB])
    expect(puts.reduce((n, p) => n + p.size, 0)).toBe(20 * MB)
  })

  it('停掉以后不再传，后端那份也删掉', async () => {
    const { calls } = fakeServer()
    const controller = new AbortController()
    const sending = sendInParts(bigFile(40 * MB), (f) => {
      if (f > 0.1) controller.abort()
    }, controller.signal)
    await expect(sending).rejects.toMatchObject({ code: 'aborted' })
    await vi.waitFor(() => expect(calls).toContain('DELETE /api/uploads/u1'))
  })
})

describe('cancelling at an awkward moment', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=t1'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('最后一块的回应丢了、等着重试时取消：不算传成，后端那份删掉，也不变成附件', async () => {
    const { calls } = fakeServer({ failAt: [4 * MB], lostReply: [4 * MB] })
    const controller = new AbortController()
    vi.spyOn(uploadTiming, 'wait').mockImplementation(async () => controller.abort())
    await expect(uploadFile('c1', bigFile(10 * MB), () => undefined, controller.signal)).rejects.toMatchObject({ code: 'aborted' })
    await vi.waitFor(() => expect(calls).toContain('DELETE /api/uploads/u1'))
    expect(calls.some((c) => c.includes('uploadId='))).toBe(false)
  })

  it.each([
    ['聊天附件', (file: File, signal: AbortSignal) => uploadFile('c1', file, () => undefined, signal)],
    ['网盘', (file: File, signal: AbortSignal) => uploadToDrive(file, null, null, () => undefined, signal)],
  ])('小文件刚点上传就取消，什么也不发：%s', async (_name, upload) => {
    const { puts } = fakeServer()
    const controller = new AbortController()
    const uploading = upload(new File(['x'], 'a.txt'), controller.signal)
    controller.abort()
    await expect(uploading).rejects.toMatchObject({ code: 'aborted' })
    expect(puts).toEqual([])
  })
})

describe('uploadFile with a big file', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=t1'
  })
  afterEach(() => vi.unstubAllGlobals())

  it('超过 8 MB 的分片传，传完带 uploadId 变成会话里的附件', async () => {
    const { calls } = fakeServer()
    const attachment = await uploadFile('c1', bigFile(10 * MB), () => undefined)
    expect(attachment.id).toBe('a1')
    expect(calls).toContain('POST /api/conversations/c1/attachments?uploadId=u1')
  })
})
