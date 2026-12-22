// 语音消息：录音、波形和时长的写法。录好的一段话当附件上传（带时长和波形），消息里显示成播放条

/** 最长 2 分钟，到点自动停下发出去；不到 1 秒不发（多半是点错了） */
export const MAX_VOICE_MS = 120_000
export const MIN_VOICE_MS = 1_000
/** 存下来的波形有几格（后端最多收 64 格） */
export const WAVE_BARS = 48
/** 多久量一次音量、刷新一次计时 */
const TICK_MS = 100

/**
 * 能不能录音。麦克风只在安全的地址（https 或 localhost）下有：局域网 IP 上是 insecure，
 * 老浏览器没有 MediaRecorder 是 unsupported
 */
export type VoiceSupport = 'ok' | 'insecure' | 'unsupported'

export function voiceSupport(): VoiceSupport {
  if (typeof window === 'undefined') return 'unsupported'
  if (window.isSecureContext === false) return 'insecure'
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return 'unsupported'
  return 'ok'
}

/** 0:07、1:05 */
export function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** 浏览器能录的格式里挑一个：Chrome、Edge、安卓是 webm，Safari、iPhone 是 mp4，Firefox 是 ogg */
function pickMimeType(): string {
  const wanted = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return wanted.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? ''
}

/** 文件名按格式给扩展名（只用来显示和下载） */
export function voiceFileName(mimeType: string): string {
  const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'
  return `voice.${ext}`
}

/**
 * 录音时量到的一串音量（0–1）压成 bars 格，每格一个 0–9 的数字。按最响的那格放大：
 * 小声说话也看得出起伏。没量到声音时全是 0
 */
export function compressWaveform(levels: number[], bars = WAVE_BARS): string {
  if (levels.length === 0) return '0'.repeat(bars)
  const buckets: number[] = []
  for (let i = 0; i < bars; i++) {
    const from = Math.floor((i * levels.length) / bars)
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / bars))
    buckets.push(Math.max(...levels.slice(from, to)))
  }
  const peak = Math.max(...buckets)
  if (peak <= 0) return '0'.repeat(bars)
  return buckets.map((v) => Math.round((v / peak) * 9)).join('')
}

/** 存下来的波形换成 count 根竖条的高度（0–1）。没有波形时给一排高低差不多的竖条 */
export function expandWaveform(waveform: string | null | undefined, count: number): number[] {
  const digits = waveform && /^[0-9]+$/.test(waveform) ? [...waveform].map(Number) : null
  return Array.from({ length: count }, (_, i) => {
    if (!digits) return 0.35 + 0.15 * Math.sin(i * 1.7)
    const d = digits[Math.min(digits.length - 1, Math.floor((i * digits.length) / count))]
    return d / 9
  })
}

export interface Recording {
  blob: Blob
  mimeType: string
  durationMs: number
  waveform: string
}

/**
 * 一次录音：open() 拿麦克风（第一次会问用户），start() 开始，stop() 拿到录好的音频，cancel() 扔掉。
 * 不管哪种结束都会关掉麦克风（浏览器标签上的红点消失）。
 */
export class VoiceRecorder {
  private static live = 0
  /** 正在录音：这时不能自己刷新页面（lib/appUpdate.ts） */
  static get recording() {
    return VoiceRecorder.live > 0
  }
  private readonly stream: MediaStream
  private readonly recorder: MediaRecorder
  private readonly chunks: Blob[] = []
  private readonly levels: number[] = []
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private timer: number | undefined
  private startedAt = 0
  private stopped = false
  private counted = false
  /** 每 100 毫秒：录了多久、现在的音量（0–1） */
  onTick: ((elapsedMs: number, level: number) => void) | null = null
  /** 录满 2 分钟 */
  onLimit: (() => void) | null = null

  private constructor(stream: MediaStream) {
    this.stream = stream
    const mimeType = pickMimeType()
    this.recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined)
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data)
    }
    try {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Context) {
        this.context = new Context()
        this.analyser = this.context.createAnalyser()
        this.analyser.fftSize = 1024
        this.context.createMediaStreamSource(stream).connect(this.analyser)
      }
    } catch {
      // 量不了音量也能录，只是波形是平的
      this.context = null
      this.analyser = null
    }
  }

  /** 拿麦克风。用户拒绝时抛 NotAllowedError，没有麦克风时抛 NotFoundError */
  static async open(): Promise<VoiceRecorder> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    try {
      return new VoiceRecorder(stream)
    } catch (e) {
      stream.getTracks().forEach((track) => track.stop())
      throw e
    }
  }

  start() {
    VoiceRecorder.live++
    this.counted = true
    this.startedAt = performance.now()
    this.recorder.start(1000)
    this.timer = window.setInterval(() => {
      const elapsed = performance.now() - this.startedAt
      const level = this.level()
      this.levels.push(level)
      this.onTick?.(elapsed, level)
      if (elapsed >= MAX_VOICE_MS) this.onLimit?.()
    }, TICK_MS)
  }

  /** 现在的音量：一小段波形的均方根，放大一点让说话声大概落在 0.2–1 */
  private level(): number {
    if (!this.analyser) return 0
    const data = new Uint8Array(this.analyser.fftSize)
    this.analyser.getByteTimeDomainData(data)
    let sum = 0
    for (const v of data) sum += ((v - 128) / 128) ** 2
    return Math.min(1, Math.sqrt(sum / data.length) * 4)
  }

  stop(): Promise<Recording> {
    const durationMs = Math.min(MAX_VOICE_MS, performance.now() - this.startedAt)
    return new Promise((resolve) => {
      const done = () => {
        const mimeType = (this.recorder.mimeType || this.chunks[0]?.type || 'audio/webm').split(';')[0]
        resolve({
          blob: new Blob(this.chunks, { type: mimeType }),
          mimeType,
          durationMs,
          waveform: compressWaveform(this.levels),
        })
      }
      this.recorder.onstop = done
      // 已经自己停了（麦克风被拔掉、被别的程序拿走）：不会再有 onstop，录到的直接交出去
      if (this.recorder.state === 'inactive') done()
      this.finish()
    })
  }

  cancel() {
    this.recorder.onstop = null
    this.finish()
  }

  private finish() {
    if (this.stopped) return
    this.stopped = true
    if (this.counted) VoiceRecorder.live--
    window.clearInterval(this.timer)
    if (this.recorder.state !== 'inactive') this.recorder.stop()
    this.stream.getTracks().forEach((track) => track.stop())
    void this.context?.close().catch(() => undefined)
  }
}
