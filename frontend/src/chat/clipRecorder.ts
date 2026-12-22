import { pickVideoType } from './videoFormat'

/** 录好的一段：文件和从真正开始录到停下的时长 */
export interface Clip {
  file: File
  durationMs: number
}

/** 停下时的结果：录到了；什么都没录到（编码器没跟上）；不要了 */
export type StopResult = Clip | 'empty' | null

/** 录的一段：每段用自己的，上一段还没收尾就开始下一段也不会混在一起 */
interface Take {
  recorder: MediaRecorder
  chunks: Blob[]
  startedAt: number | null
  /** 录像机停了以后的结果；stop 之前就自己停了（编码器出错、画面断了）也留着，等 stop 来拿 */
  result: Clip | 'empty' | null
  settle: ((result: StopResult) => void) | null
}

/** 录像机已经停了却一直没说停好：最多等这么久，有多少算多少 */
const STOP_WAIT_MS = 1_000

/** 文件名带上录的时间：video-20261208-153012.webm */
export function stampedName(prefix: string, ext: string) {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${prefix}-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${ext}`
}

/**
 * 录一段视频（相机弹窗、圆形视频消息共用）。
 * 一建好就先开一个丢掉的录制预热编码器：不预热的话第一次录的头几秒是空的，录得短就整段都没有。
 * 出了第一块数据（或者等满 5 秒）预热就算好了；没好时 start 先记着，好了马上开始。
 * 计时从 MediaRecorder 真的开始那一刻算（onstart 事件的 timeStamp 和 performance.now 同一个起点）。
 */
export class ClipRecorder {
  private warm = false
  private stopWarm = () => {}
  private pending: (() => void) | null = null
  private take: Take | null = null
  /** 预热好了却开始不了 */
  private broken = false

  private readonly stream: MediaStream
  private readonly options: { videoBits: number; audioBits: number; prefix: string }

  constructor(stream: MediaStream, options: { videoBits: number; audioBits: number; prefix: string }) {
    this.stream = stream
    this.options = options
    this.warmUp()
  }

  /** 浏览器能不能录 */
  static supported() {
    return typeof MediaRecorder !== 'undefined'
  }

  /** 已经录了多久（毫秒）；还没真的开始是 0 */
  get elapsed() {
    const startedAt = this.take?.startedAt ?? null
    return startedAt === null ? 0 : performance.now() - startedAt
  }

  /** 没人叫停就自己停了，或者根本开始不了：界面该收尾了（调 stop 拿已经录到的） */
  get ended() {
    return this.broken || (this.take !== null && this.take.result !== null)
  }

  /** 在录（含「等预热好了就开始」） */
  get active() {
    return this.take !== null || this.pending !== null
  }

  private create(): MediaRecorder | null {
    const type = pickVideoType()
    try {
      return new MediaRecorder(this.stream, { ...(type ? { mimeType: type } : {}),
        videoBitsPerSecond: this.options.videoBits, audioBitsPerSecond: this.options.audioBits })
    } catch {
      return null
    }
  }

  private warmUp() {
    if (!ClipRecorder.supported()) {
      this.warm = true
      return
    }
    const r = this.create()
    if (!r) {
      this.warm = true
      return
    }
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      window.clearTimeout(timeout)
      r.ondataavailable = null
      if (r.state !== 'inactive') r.stop()
      this.warm = true
      const next = this.pending
      this.pending = null
      next?.()
    }
    const timeout = window.setTimeout(finish, 5_000)
    r.ondataavailable = finish
    this.stopWarm = () => {
      this.pending = null
      finish()
    }
    try {
      r.start(250)
    } catch {
      finish()
    }
  }

  /** 开始录。不能录（浏览器不支持、建不了录像机）返回 false */
  start(): boolean {
    if (this.active) return true
    this.broken = false
    if (!ClipRecorder.supported()) return false
    if (!this.warm) {
      this.pending = () => {
        if (!this.begin()) this.broken = true
      }
      return true
    }
    return this.begin()
  }

  private begin(): boolean {
    const r = this.create()
    if (!r) return false
    const take: Take = { recorder: r, chunks: [], startedAt: null, result: null, settle: null }
    r.ondataavailable = (e) => {
      if (e.data.size > 0) take.chunks.push(e.data)
    }
    r.onstart = (e) => {
      take.startedAt = e.timeStamp
    }
    r.onstop = () => this.wrapUp(take)
    try {
      r.start(1000)
    } catch {
      return false
    }
    this.take = take
    return true
  }

  /** 这一段录完了：拼成文件，交给等着的 stop（还没人来拿就留着） */
  private wrapUp(take: Take) {
    if (take.result !== null) return
    const mime = (take.recorder.mimeType || pickVideoType() || 'video/webm').split(';')[0]
    const blob = new Blob(take.chunks, { type: mime })
    const durationMs = take.startedAt === null ? 0 : performance.now() - take.startedAt
    const file = new File([blob], stampedName(this.options.prefix, mime.includes('mp4') ? 'mp4' : 'webm'), { type: mime })
    take.result = blob.size === 0 ? 'empty' : { file, durationMs }
    take.chunks = []
    take.settle?.(take.result)
  }

  /** 停下。keep 为 false 时扔掉录到的；返回录好的那段（没录到是 'empty'，扔掉或根本没开始是 null） */
  stop(keep = true): Promise<StopResult> {
    if (this.pending) {
      // 还在等预热：根本没开始录
      this.pending = null
      return Promise.resolve(null)
    }
    const broken = this.broken
    this.broken = false
    const take = this.take
    this.take = null
    if (!take) return Promise.resolve(keep && broken ? 'empty' : null)
    const r = take.recorder
    if (!keep) {
      r.onstop = null
      r.ondataavailable = null
      if (r.state !== 'inactive') r.stop()
      return Promise.resolve(null)
    }
    if (take.result !== null) return Promise.resolve(take.result)
    return new Promise((resolve) => {
      take.settle = resolve
      if (r.state !== 'inactive') r.stop()
      // 刚刚自己停的，最后一块和 onstop 还在路上
      else window.setTimeout(() => this.wrapUp(take), STOP_WAIT_MS)
    })
  }

  /** 不再用了（关弹窗、换摄像头）：停掉预热和在录的，不留结果 */
  dispose() {
    this.stopWarm()
    void this.stop(false)
  }
}
