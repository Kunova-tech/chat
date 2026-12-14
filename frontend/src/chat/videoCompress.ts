// 发视频前先在本机压缩：手机拍的视频（iPhone 的 .mov 常是 HEVC、4K 或 1080p，几十上百 MB）用 4G 传很慢，
// 先缩成长边 1280、约 2.5 Mbps 的 H.264/AAC MP4 再传，快很多。
// 压不了（没有 WebCodecs、不是安全上下文、编码器不支持）、压了省不了多少、出错、压得太慢，都照原文件传，不跟用户说。
// 真正干活的是 Mediabunny（videoTranscode.ts），体积大，只在真要压的时候才加载。一次只压一个：手机上同时开几个编码器会卡、会爆内存
import type { ShellFile } from '../native/shellUpload'
import type { OpenedVideo } from './videoTranscode'

// 下面这些数一起决定压不压、压成什么样
/** 比这小的视频不压：本来就传得快，省下的几 MB 不值得先等压缩 */
export const COMPRESS_MIN_BYTES = 8 * 1024 * 1024
/** 长边最多这么多像素（720p）：聊天里、手机上看足够清楚；4K、1080p 缩到这么大体积小很多 */
export const TARGET_LONG_SIDE = 1280
/** 画面码率：720p 的 H.264 用 2.5 Mbps 画面还干净，一分钟约 19 MB（iPhone 1080p 原片一分钟一百多 MB） */
export const TARGET_VIDEO_BPS = 2_500_000
/** 声音：原来是 AAC 的原样拷过去（不损失、不费时间）；别的格式重新编码成这个码率的 AAC */
export const TARGET_AUDIO_BPS = 128_000
/** 帧率最多 30：60 帧、慢动作的视频降到 30，聊天里看不出差别，编码也快一倍 */
export const MAX_FPS = 30
/** 压完至少小两成才用压过的：省得更少不如发原文件（画质还更好） */
export const MIN_SAVING = 0.2
/** 原来的码率要比目标高出这么多才算「码率高」（相机录的、已经压过的视频码率差不多，不再压一遍） */
const BITRATE_MARGIN = 1.25
/** 超过 20 分钟的不压：手机上要压很久，压出来的文件也整个在内存里 */
export const MAX_DURATION_SEC = 20 * 60
/** 压缩最多等多久：视频长度的 3 倍，至少 1 分钟。手机硬件编码一般比实时快，太慢说明这台设备不行，还不如直接传 */
export const compressTimeoutMs = (durationSec: number) => Math.max(60_000, durationSec * 3000)
/** 压了这么久以后按进度估算：照这个速度会超时的，不等到超时，现在就放弃 */
const ESTIMATE_AFTER_MS = 10_000

/** 读出来的视频信息：显示时的宽高（已经按旋转信息转过，竖拍的就是竖的）、时长、帧率、声音的编码（没有声音是 null） */
export interface VideoInfo {
  width: number
  height: number
  durationSec: number
  fps: number
  audioCodec: string | null
}

/** 怎么压：给了宽就按宽缩、给了高就按高缩（另一边按比例，竖拍的还是竖的）；frameRate 降帧；声音拷过去还是重新编码 */
export interface CompressPlan {
  width?: number
  height?: number
  frameRate?: number
  audio: 'copy' | 'encode' | null
}

/** 这个浏览器能不能压：要有 WebCodecs，只在 https 和 localhost 上有（局域网 IP 的 http 没有） */
export function canCompressHere(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === true
    && typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function'
}

/**
 * 值得试着压一下的文件（只看类型和大小，不读内容）：网页里拿得到内容的视频（安卓外壳那边的 ShellFile 不算），够大，浏览器能压。
 * 是不是真压，要读出分辨率、码率以后由 planCompression 定
 */
export function worthTrying(file: File | ShellFile): file is File {
  return file instanceof File && file.type.startsWith('video/') && file.size > COMPRESS_MIN_BYTES && canCompressHere()
}

/**
 * 读出视频信息以后定怎么压，不压返回 null：
 * 时长不对或太长的不压；分辨率不超过 720p、码率也不高的不压（相机录的、别人压过的）；
 * 按目标码率估算压完省不到两成的不压
 */
export function planCompression(size: number, info: VideoInfo): CompressPlan | null {
  const { width, height, durationSec, fps } = info
  if (!(durationSec > 0) || durationSec > MAX_DURATION_SEC || !(width > 0) || !(height > 0)) return null
  const bigFrame = Math.max(width, height) > TARGET_LONG_SIDE
  const bitrate = (size * 8) / durationSec
  const highBitrate = bitrate > (TARGET_VIDEO_BPS + TARGET_AUDIO_BPS) * BITRATE_MARGIN
  if (!bigFrame && !highBitrate) return null
  const expected = (durationSec * (TARGET_VIDEO_BPS + TARGET_AUDIO_BPS)) / 8
  if (expected > size * (1 - MIN_SAVING)) return null
  return {
    ...(bigFrame ? (width >= height ? { width: TARGET_LONG_SIDE } : { height: TARGET_LONG_SIDE }) : {}),
    ...(fps > MAX_FPS + 0.5 ? { frameRate: MAX_FPS } : {}),
    audio: info.audioCodec === null ? null : info.audioCodec === 'aac' ? 'copy' : 'encode',
  }
}

/** 压出来的文件名：换成 .mp4（IMG_0001.MOV → IMG_0001.mp4） */
export function mp4Name(name: string): string {
  const base = name.replace(/\.[^./\\]{1,5}$/, '')
  return `${base || 'video'}.mp4`
}

/** 排队：前一个压完（或放弃）才开始下一个 */
let queue: Promise<unknown> = Promise.resolve()

/**
 * 排进压视频的队里：一次只压一个，网页自己压的和安卓外壳压的（native/shellCompress.ts）排在同一个队里。
 * 轮到时已经停掉（signal）的不压，返回 null
 */
export function oneAtATime<T>(signal: AbortSignal, compress: () => Promise<T | null>): Promise<T | null> {
  const run = queue.then(() => (signal.aborted ? null : compress()))
  queue = run.catch(() => null)
  return run
}

/**
 * 压一个视频：返回压好的 MP4；不压、压不了、不划算、出错、太慢、中途停掉（signal）都返回 null，调用方照原文件传。
 * onProgress 是 0–1。排在别的视频后面时先等着（进度一直是 0）
 */
export function compressVideo(file: File, options: { signal: AbortSignal; onProgress: (fraction: number) => void }): Promise<File | null> {
  return oneAtATime(options.signal, () => compressNow(file, options))
}

async function compressNow(file: File, { signal, onProgress }: { signal: AbortSignal; onProgress: (fraction: number) => void }) {
  // 停掉压缩的两种原因：调用方不要了（删了草稿、退出登录），或者太慢了
  const stop = new AbortController()
  const onAbort = () => stop.abort()
  signal.addEventListener('abort', onAbort)
  let timer: ReturnType<typeof setTimeout> | undefined
  let opened: OpenedVideo | null = null
  try {
    const { openVideo } = await import('./videoTranscode')
    if (stop.signal.aborted) return null
    opened = await openVideo(file)
    if (!opened || stop.signal.aborted) return null
    const plan = planCompression(file.size, opened.info)
    if (!plan) return null
    const limit = compressTimeoutMs(opened.info.durationSec)
    const begun = Date.now()
    timer = setTimeout(() => stop.abort(), limit)
    const smaller = await opened.convert(plan, stop.signal, (fraction) => {
      onProgress(fraction)
      const spent = Date.now() - begun
      if (spent > ESTIMATE_AFTER_MS && fraction > 0 && spent / fraction > limit) stop.abort()
    })
    if (!smaller || stop.signal.aborted) return null
    // 只记大小和用时，不记文件名
    console.debug(`video compress: ${file.size} -> ${smaller.size} bytes in ${Date.now() - begun} ms`)
    if (smaller.size > file.size * (1 - MIN_SAVING)) return null
    return new File([smaller], mp4Name(file.name), { type: 'video/mp4', lastModified: file.lastModified })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    opened?.close()
  }
}
