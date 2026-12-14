import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompressPlan, VideoInfo } from './videoCompress'

// 发视频前先在本机压缩：什么时候压、压成什么样，压不了、不划算、出错、太慢都照原文件传（返回 null），一次只压一个

/** 假的 Mediabunny：测试里决定读出来的信息、压出来多大、什么时候压完 */
type Convert = { plan: CompressPlan; signal: AbortSignal; progress: (p: number) => void; done: (b: Blob | null) => void; fail: (e: unknown) => void }
const fake = vi.hoisted(() => ({
  info: null as VideoInfo | null,
  openError: null as unknown,
  opened: [] as string[],
  converts: [] as Convert[],
  closed: 0,
}))
vi.mock('./videoTranscode', () => ({
  openVideo: vi.fn(async (file: File) => {
    fake.opened.push(file.name)
    if (fake.openError) throw fake.openError
    if (!fake.info) return null
    return {
      info: fake.info,
      convert: (plan: CompressPlan, signal: AbortSignal, progress: (p: number) => void) => new Promise<Blob | null>((done, fail) => {
        fake.converts.push({ plan, signal, progress, done, fail })
        signal.addEventListener('abort', () => fail(new Error('canceled')))
      }),
      close: () => fake.closed++,
    }
  }),
}))

const {
  COMPRESS_MIN_BYTES, MAX_FPS, TARGET_LONG_SIDE, canCompressHere, compressTimeoutMs, compressVideo, mp4Name, planCompression, worthTrying,
} = await import('./videoCompress')

const MB = 1024 * 1024
/** 不真的分配几十 MB：只改 size */
const sized = (name: string, type: string, size: number) => {
  const f = new File(['x'], name, { type })
  Object.defineProperty(f, 'size', { value: size })
  return f
}
const info = (change: Partial<VideoInfo> = {}): VideoInfo => ({ width: 1920, height: 1080, durationSec: 30, fps: 30, audioCodec: 'aac', ...change })
/** 让排着的 Promise 往下走 */
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('when to compress', () => {
  it('an iPhone 1080p landscape video shrinks to 1280 wide, keeping AAC audio as is', () => {
    // 30 秒 60 MB ≈ 16 Mbps
    expect(planCompression(60 * MB, info())).toEqual({ width: TARGET_LONG_SIDE, audio: 'copy' })
  })

  it('a portrait video (rotation already applied) stays portrait: the height is the long side', () => {
    expect(planCompression(60 * MB, info({ width: 1080, height: 1920 }))).toEqual({ height: TARGET_LONG_SIDE, audio: 'copy' })
    expect(planCompression(200 * MB, info({ width: 2160, height: 3840 }))).toMatchObject({ height: TARGET_LONG_SIDE })
  })

  it('60 fps and slow motion drop to 30 fps; audio that isn’t AAC is re-encoded; no audio stays silent', () => {
    expect(planCompression(60 * MB, info({ fps: 59.94, audioCodec: 'opus' }))).toEqual({ width: TARGET_LONG_SIDE, frameRate: MAX_FPS, audio: 'encode' })
    expect(planCompression(60 * MB, info({ fps: 30.2, audioCodec: null }))).toEqual({ width: TARGET_LONG_SIDE, audio: null })
  })

  it('a 720p video with a high bitrate is re-encoded without resizing', () => {
    // 30 秒 40 MB ≈ 11 Mbps
    expect(planCompression(40 * MB, info({ width: 1280, height: 720 }))).toEqual({ audio: 'copy' })
  })

  it('skips videos that are already small enough: camera recordings, low bitrates, little to gain', () => {
    // 相机录的 720p，约 1.3 Mbps
    expect(planCompression(10 * MB, info({ width: 1280, height: 720, durationSec: 60 }))).toBeNull()
    // 1080p 但码率只有约 3 Mbps：压完省不到两成
    expect(planCompression(11 * MB, info({ durationSec: 30 }))).toBeNull()
  })

  it('skips videos with no duration, odd sizes or longer than 20 minutes', () => {
    expect(planCompression(60 * MB, info({ durationSec: 0 }))).toBeNull()
    expect(planCompression(60 * MB, info({ durationSec: Number.NaN }))).toBeNull()
    expect(planCompression(60 * MB, info({ width: 0 }))).toBeNull()
    expect(planCompression(3000 * MB, info({ durationSec: 21 * 60 }))).toBeNull()
  })

  it('the time limit grows with the video, at least a minute', () => {
    expect(compressTimeoutMs(5)).toBe(60_000)
    expect(compressTimeoutMs(120)).toBe(360_000)
  })

  it('the compressed file is named .mp4', () => {
    expect(mp4Name('IMG_0001.MOV')).toBe('IMG_0001.mp4')
    expect(mp4Name('trip.2026.webm')).toBe('trip.2026.mp4')
    expect(mp4Name('clip')).toBe('clip.mp4')
    expect(mp4Name('')).toBe('video.mp4')
  })
})

describe('whether to try at all', () => {
  afterEach(() => vi.unstubAllGlobals())

  const supported = () => {
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('VideoEncoder', class {})
    vi.stubGlobal('VideoDecoder', class {})
  }

  it('only big videos picked in the browser, where WebCodecs works', () => {
    supported()
    expect(canCompressHere()).toBe(true)
    expect(worthTrying(sized('IMG_0001.MOV', 'video/quicktime', 50 * MB))).toBe(true)
    expect(worthTrying(sized('small.mp4', 'video/mp4', COMPRESS_MIN_BYTES))).toBe(false)
    expect(worthTrying(sized('big.zip', 'application/zip', 50 * MB))).toBe(false)
    // 安卓外壳那边的文件网页拿不到内容
    expect(worthTrying({ shell: 'gallery', id: 'x', name: 'v.mp4', size: 50 * MB, type: 'video/mp4' })).toBe(false)
  })

  it('not on plain http (LAN IP) or without VideoEncoder', () => {
    supported()
    vi.stubGlobal('isSecureContext', false)
    expect(worthTrying(sized('IMG_0001.MOV', 'video/quicktime', 50 * MB))).toBe(false)
    supported()
    vi.stubGlobal('VideoEncoder', undefined)
    expect(worthTrying(sized('IMG_0001.MOV', 'video/quicktime', 50 * MB))).toBe(false)
  })
})

describe('compressing', () => {
  beforeEach(() => {
    fake.info = info()
    fake.openError = null
    fake.opened.length = 0
    fake.converts.length = 0
    fake.closed = 0
    vi.spyOn(console, 'debug').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const big = () => sized('IMG_0001.MOV', 'video/quicktime', 60 * MB)
  const run = (file = big(), controller = new AbortController(), onProgress = vi.fn()) =>
    ({ result: compressVideo(file, { signal: controller.signal, onProgress }), controller, onProgress })
  const smaller = (bytes: number) => {
    const b = new Blob(['x'])
    Object.defineProperty(b, 'size', { value: bytes })
    return b
  }

  it('returns an .mp4 file when it comes out much smaller, reporting progress', async () => {
    const { result, onProgress } = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    expect(fake.converts[0].plan).toEqual({ width: 1280, audio: 'copy' })
    fake.converts[0].progress(0.5)
    expect(onProgress).toHaveBeenCalledWith(0.5)
    fake.converts[0].done(smaller(10 * MB))
    const file = await result
    expect(file).toBeInstanceOf(File)
    expect(file!.name).toBe('IMG_0001.mp4')
    expect(file!.type).toBe('video/mp4')
    expect(fake.closed).toBe(1)
  })

  it('keeps the original when it isn’t at least 20% smaller', async () => {
    const { result } = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    fake.converts[0].done(smaller(50 * MB))
    expect(await result).toBeNull()
  })

  it('keeps the original when the video can’t be read, the encoder isn’t supported, or anything throws', async () => {
    fake.info = null
    expect(await run().result).toBeNull()
    fake.info = info()
    fake.openError = new Error('broken file')
    expect(await run().result).toBeNull()
    fake.openError = null
    // 编码器不支持：Mediabunny 丢掉了轨，convert 返回 null
    const unsupported = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    fake.converts[0].done(null)
    expect(await unsupported.result).toBeNull()
    const failing = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(2))
    fake.converts[1].fail(new Error('decoder error'))
    expect(await failing.result).toBeNull()
  })

  it('doesn’t even start when the video doesn’t need it', async () => {
    fake.info = info({ width: 1280, height: 720, durationSec: 300 })
    expect(await run().result).toBeNull()
    expect(fake.converts).toHaveLength(0)
  })

  it('cancel stops the conversion', async () => {
    const { result, controller } = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    controller.abort()
    expect(fake.converts[0].signal.aborted).toBe(true)
    expect(await result).toBeNull()
  })

  it('gives up when it takes too long', async () => {
    vi.useFakeTimers()
    const { result } = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    // 30 秒的视频最多等 90 秒
    await vi.advanceTimersByTimeAsync(89_000)
    expect(fake.converts[0].signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(fake.converts[0].signal.aborted).toBe(true)
    expect(await result).toBeNull()
  })

  it('gives up early when the progress says it won’t finish in time', async () => {
    vi.useFakeTimers()
    const { result } = run()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(20_000)
    // 20 秒才 10%：照这个速度要 200 秒，超过 90 秒
    fake.converts[0].progress(0.1)
    expect(fake.converts[0].signal.aborted).toBe(true)
    expect(await result).toBeNull()
  })

  it('compresses one video at a time', async () => {
    const first = run(sized('a.mov', 'video/quicktime', 60 * MB))
    const second = run(sized('b.mov', 'video/quicktime', 60 * MB))
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    await flush()
    expect(fake.opened).toEqual(['a.mov'])
    fake.converts[0].done(smaller(10 * MB))
    expect((await first.result)!.name).toBe('a.mp4')
    await vi.waitFor(() => expect(fake.converts).toHaveLength(2))
    expect(fake.opened).toEqual(['a.mov', 'b.mov'])
    fake.converts[1].done(smaller(10 * MB))
    expect((await second.result)!.name).toBe('b.mp4')
  })

  it('a video removed while waiting in line is skipped', async () => {
    const first = run(sized('a.mov', 'video/quicktime', 60 * MB))
    const second = run(sized('b.mov', 'video/quicktime', 60 * MB))
    second.controller.abort()
    await vi.waitFor(() => expect(fake.converts).toHaveLength(1))
    fake.converts[0].done(smaller(10 * MB))
    await first.result
    expect(await second.result).toBeNull()
    expect(fake.opened).toEqual(['a.mov'])
  })
})
