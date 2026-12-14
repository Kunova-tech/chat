import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', async (original) => ({
  ...(await original<typeof import('./bridge')>()),
  get native() {
    return shell.current
  },
}))

const { compressInShell, discardCompressed, shellCanCompress, shellWorthTrying } = await import('./shellCompress')

const MB = 1024 * 1024
const video = { shell: 'gallery' as const, id: 'v42', name: 'VID_0001.mov', size: 60 * MB, type: 'video/quicktime' }

type Compress = NonNullable<ChatNativeBridge['compressVideo']>
type Done = Awaited<ReturnType<Compress>>

/** 假的外壳：compressVideo 等着测试说压完（或者被 cancelCompress 停掉） */
function fakeShell(info: Record<string, unknown> = { nativeCompress: true }) {
  let listener: ((e: { job: string; fraction: number }) => void) | undefined
  let finish: ((v: Done) => void) | undefined
  let fail: ((e: unknown) => void) | undefined
  const bridge = {
    getInfo: vi.fn(async () => ({ version: '0.7.0', ...info })),
    addListener: vi.fn((_event: string, cb: (e: { job: string; fraction: number }) => void) => {
      listener = cb
      return { remove: vi.fn() }
    }),
    compressVideo: vi.fn<Compress>(() => new Promise<Done>((resolve, reject) => {
      finish = resolve
      fail = reject
    })),
    cancelCompress: vi.fn(async () => finish?.({ compressed: false })),
    discardCompressed: vi.fn(async () => {}),
  }
  shell.current = bridge as unknown as Partial<ChatNativeBridge>
  return {
    bridge,
    job: () => bridge.compressVideo.mock.calls[0][0].job,
    progress: (job: string, fraction: number) => listener?.({ job, fraction }),
    finish: (v: Done) => finish?.(v),
    fail: (e: unknown) => fail?.(e),
  }
}

describe('compressing a big video in the Android shell', () => {
  afterEach(() => {
    shell.current = undefined
  })

  it('only new shells that say nativeCompress can compress', async () => {
    expect(await shellCanCompress()).toBe(false)
    fakeShell({ nativeUpload: true })
    expect(await shellCanCompress()).toBe(false)
    fakeShell()
    expect(await shellCanCompress()).toBe(true)
  })

  it('only big shell videos are worth trying; already compressed ones are not', () => {
    expect(shellWorthTrying(video)).toBe(true)
    expect(shellWorthTrying({ ...video, size: 8 * MB })).toBe(false)
    expect(shellWorthTrying({ ...video, type: 'application/zip' })).toBe(false)
    expect(shellWorthTrying({ ...video, shell: 'compressed' })).toBe(false)
  })

  it('reports this job’s progress and returns the compressed file the shell will upload', async () => {
    const fake = fakeShell()
    const progress: number[] = []
    const running = compressInShell(video, { signal: new AbortController().signal, onProgress: (p) => progress.push(p) })
    await vi.waitFor(() => expect(fake.bridge.compressVideo).toHaveBeenCalled())
    expect(fake.bridge.compressVideo).toHaveBeenCalledWith({
      source: 'gallery', id: 'v42', job: expect.any(String), name: 'VID_0001.mov', type: 'video/quicktime', size: 60 * MB,
    })
    fake.progress('another-job', 0.9)
    fake.progress(fake.job(), 0.25)
    fake.finish({ compressed: true, source: 'compressed', id: 'c-1', name: 'VID_0001.mp4', size: 12 * MB, type: 'video/mp4' })
    expect(await running).toEqual({ shell: 'compressed', id: 'c-1', name: 'VID_0001.mp4', size: 12 * MB, type: 'video/mp4' })
    expect(progress).toEqual([0.25])
  })

  it('not worth it, failed or unknown: null, so the original uploads', async () => {
    const fake = fakeShell()
    const skipped = compressInShell(video, { signal: new AbortController().signal, onProgress: () => undefined })
    await vi.waitFor(() => expect(fake.bridge.compressVideo).toHaveBeenCalled())
    fake.finish({ compressed: false })
    expect(await skipped).toBeNull()

    const broken = fakeShell()
    const failed = compressInShell(video, { signal: new AbortController().signal, onProgress: () => undefined })
    await vi.waitFor(() => expect(broken.bridge.compressVideo).toHaveBeenCalled())
    broken.fail(new Error('codec'))
    expect(await failed).toBeNull()
  })

  it('aborting stops the shell’s compression; a result that comes in anyway is thrown away', async () => {
    const fake = fakeShell()
    const controller = new AbortController()
    const running = compressInShell(video, { signal: controller.signal, onProgress: () => undefined })
    await vi.waitFor(() => expect(fake.bridge.compressVideo).toHaveBeenCalled())
    fake.bridge.cancelCompress.mockImplementation(async () => {
      // 停下的那一刻正好压完了
      fake.finish({ compressed: true, source: 'compressed', id: 'c-2', name: 'VID_0001.mp4', size: MB, type: 'video/mp4' })
    })
    controller.abort()
    expect(await running).toBeNull()
    expect(fake.bridge.cancelCompress).toHaveBeenCalledWith({ job: fake.job() })
    expect(fake.bridge.discardCompressed).toHaveBeenCalledWith({ id: 'c-2' })
  })

  it('one at a time: the second waits; aborted while waiting, it never starts', async () => {
    const fake = fakeShell()
    const first = compressInShell(video, { signal: new AbortController().signal, onProgress: () => undefined })
    const controller = new AbortController()
    const second = compressInShell({ ...video, id: 'v43' }, { signal: controller.signal, onProgress: () => undefined })
    await vi.waitFor(() => expect(fake.bridge.compressVideo).toHaveBeenCalledTimes(1))
    controller.abort()
    fake.finish({ compressed: false })
    expect(await first).toBeNull()
    expect(await second).toBeNull()
    expect(fake.bridge.compressVideo).toHaveBeenCalledTimes(1)
  })

  it('discarding only touches files the shell compressed', () => {
    const fake = fakeShell()
    discardCompressed(video)
    discardCompressed(new File(['x'], 'a.mp4'))
    discardCompressed(undefined)
    discardCompressed({ ...video, shell: 'compressed', id: 'c-3' })
    expect(fake.bridge.discardCompressed.mock.calls).toEqual([[{ id: 'c-3' }]])
  })
})
