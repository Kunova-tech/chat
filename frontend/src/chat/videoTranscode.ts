// 压视频真正干活的部分：Mediabunny 读 MP4 / MOV / WebM，用浏览器的 WebCodecs 解码、缩小、重新编码，写成 H.264/AAC 的 MP4。
// 体积大，由 videoCompress.ts 用到时才动态加载，不进首页的包。怎么压、压不压由 videoCompress.ts 定
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality,
  type ConversionAudioOptions, type ConversionVideoOptions,
} from 'mediabunny'
import { TARGET_AUDIO_BPS, TARGET_VIDEO_BPS, type CompressPlan, type VideoInfo } from './videoCompress'

/** 打开的视频：信息、按计划压（压不了返回 null，停掉时抛错）、用完关掉 */
export interface OpenedVideo {
  info: VideoInfo
  convert: (plan: CompressPlan, signal: AbortSignal, onProgress: (fraction: number) => void) => Promise<Blob | null>
  close: () => void
}

/** 读出视频信息；不是视频、没有画面、这个浏览器解不了（比如没有 HEVC 硬件解码）返回 null */
export async function openVideo(file: File): Promise<OpenedVideo | null> {
  // 按块读文件，不把整个文件读进内存
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const video = await input.getPrimaryVideoTrack()
    if (!video || !(await video.canDecode())) {
      input.dispose()
      return null
    }
    const audio = await input.getPrimaryAudioTrack()
    const [width, height, durationSec, stats, audioCodec] = await Promise.all([
      video.getDisplayWidth(),
      video.getDisplayHeight(),
      input.computeDuration(),
      // 看前 120 帧估算帧率，不扫整个文件
      video.computePacketStats(120),
      audio ? audio.getCodec() : Promise.resolve(null),
    ])
    const info: VideoInfo = { width, height, durationSec, fps: stats.averagePacketRate, audioCodec: audio ? (audioCodec ?? 'unknown') : null }
    return { info, convert: (plan, signal, onProgress) => convert(input, plan, signal, onProgress), close: () => input.dispose() }
  } catch (e) {
    input.dispose()
    throw e
  }
}

async function convert(input: Input, plan: CompressPlan, signal: AbortSignal, onProgress: (fraction: number) => void) {
  const target = new BufferTarget()
  const videoOptions: ConversionVideoOptions = {
    codec: 'avc',
    ...(plan.width ? { width: plan.width } : {}),
    ...(plan.height ? { height: plan.height } : {}),
    ...(plan.frameRate ? { frameRate: plan.frameRate } : {}),
    quality: new Quality({ bitrate: TARGET_VIDEO_BPS }),
    forceTranscode: true,
  }
  // AAC 不给码率就是原样拷过去；别的格式（WebM 里的 Opus 之类）重新编码成 AAC，手机、Safari 都能放
  const audioOptions: ConversionAudioOptions = plan.audio === 'copy'
    ? { codec: 'aac' }
    : { codec: 'aac', quality: new Quality({ bitrate: TARGET_AUDIO_BPS }) }
  const conversion = await Conversion.init({
    input,
    output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }),
    // 只要主画面和主声音（iPhone 录的空间音频那种额外的声音轨不要）
    tracks: 'primary',
    video: videoOptions,
    audio: audioOptions,
    showWarnings: false,
  })
  // 编码器不支持（VideoEncoder / AudioEncoder 的 isConfigSupported 说不行）的轨会被丢掉：不能发一个没声音的视频，照原文件传
  if (!conversion.isValid || conversion.discardedTracks.length > 0) return null
  if (signal.aborted) return null
  const cancel = () => void conversion.cancel()
  signal.addEventListener('abort', cancel)
  conversion.onProgress = (fraction) => onProgress(fraction)
  try {
    await conversion.execute()
  } finally {
    signal.removeEventListener('abort', cancel)
  }
  return target.buffer ? new Blob([target.buffer], { type: 'video/mp4' }) : null
}
