import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', async (original) => ({
  ...(await original<typeof import('./bridge')>()),
  get native() {
    return shell.current
  },
}))

const { sendFromShell, uploadShellFile } = await import('./shellUpload')

const UPLOAD = '0b6f3f5e-8f0a-4c1e-9d55-2f3c1a7b9e10'
const file = { shell: 'share' as const, id: 's1', name: 'KH总结1.0.mp4', size: 300, type: 'video/mp4' }

/** 假的外壳：uploadFile 先报两次进度再传完（或者等着被停） */
function fakeShell(options: { hang?: boolean } = {}) {
  let listener: ((e: { uploadId: string; received: number }) => void) | undefined
  let finish: ((v: { received: number }) => void) | undefined
  let fail: ((e: unknown) => void) | undefined
  const bridge = {
    addListener: vi.fn((_event: string, cb: (e: { uploadId: string; received: number }) => void) => {
      listener = cb
      return { remove: vi.fn() }
    }),
    uploadFile: vi.fn((o: { uploadId: string; size: number }) => new Promise<{ received: number }>((resolve, reject) => {
      finish = resolve
      fail = reject
      listener?.({ uploadId: 'someone-else', received: 999 })
      listener?.({ uploadId: o.uploadId, received: 100 })
      if (!options.hang) {
        listener?.({ uploadId: o.uploadId, received: o.size })
        resolve({ received: o.size })
      }
    })),
    cancelUpload: vi.fn(async () => {
      fail?.({ code: 'aborted' })
    }),
  }
  shell.current = bridge as unknown as Partial<ChatNativeBridge>
  return { bridge, finish: () => finish?.({ received: 300 }) }
}

function fakeServer() {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (url === '/api/uploads') return new Response(JSON.stringify({ id: UPLOAD, size: 300, received: 0 }), { status: 201 })
    if (url.includes('uploadId=')) return new Response(JSON.stringify({ id: 'a1', fileName: file.name }), { status: 201 })
    return new Response(null, { status: 204 })
  }))
  return calls
}

describe('uploading through the Android shell', () => {
  beforeEach(() => {
    document.cookie = 'XSRF-TOKEN=t1'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    shell.current = undefined
  })

  it('网页开始上传，外壳从手机存储传，传完变成会话里的附件', async () => {
    const calls = fakeServer()
    const { bridge } = fakeShell()
    const progress: number[] = []
    const attachment = await uploadShellFile('c1', file, (f) => progress.push(f))
    expect(attachment.id).toBe('a1')
    expect(bridge.uploadFile).toHaveBeenCalledWith({ source: 'share', id: 's1', uploadId: UPLOAD, size: 300 })
    // 别的上传的进度不算
    expect(progress).toEqual([100 / 300, 1, 1])
    expect(calls).toEqual(['POST /api/uploads', `POST /api/conversations/c1/attachments?uploadId=${UPLOAD}`])
  })

  it('删掉附件时外壳停下，后端那份也删掉', async () => {
    const calls = fakeServer()
    const { bridge } = fakeShell({ hang: true })
    const controller = new AbortController()
    const sending = sendFromShell(file, () => undefined, controller.signal)
    await vi.waitFor(() => expect(bridge.uploadFile).toHaveBeenCalled())
    controller.abort()
    await expect(sending).rejects.toMatchObject({ code: 'aborted' })
    expect(bridge.cancelUpload).toHaveBeenCalledWith({ uploadId: UPLOAD })
    await vi.waitFor(() => expect(calls).toContain(`DELETE /api/uploads/${UPLOAD}`))
  })
})
