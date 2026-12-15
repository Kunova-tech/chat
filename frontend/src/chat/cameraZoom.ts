/**
 * 录的时候放大（相机弹窗、圆形视频消息共用）。
 * 摄像头自己能变焦（安卓 Chrome 大多有 track 的 zoom 能力）就让它变焦，画面清楚；
 * 不能（iPhone 的 Safari）就在 canvas 上裁中间一块放大，录的也是这个 canvas，最多 3×，再大太糊。
 */

/** 数字放大（裁画面）最多几倍 */
export const MAX_DIGITAL_ZOOM = 3
/** 摄像头自己变焦最多用到几倍 */
export const MAX_HARDWARE_ZOOM = 8

export interface ZoomRange {
  min: number
  max: number
  /** 摄像头自己变焦；false 是裁画面 */
  hardware: boolean
  /** 有补光灯（安卓 Chrome 的后置摄像头一般有） */
  torch: boolean
}

interface ZoomCapabilities {
  zoom?: { min: number; max: number }
  torch?: boolean
}

/** 这个摄像头能怎么放大 */
export function zoomRange(track: MediaStreamTrack | undefined): ZoomRange {
  const caps = (track?.getCapabilities?.() ?? {}) as ZoomCapabilities
  const torch = caps.torch === true
  const zoom = caps.zoom
  if (zoom && Number.isFinite(zoom.max) && zoom.max > 1) {
    return { min: Math.max(0.5, zoom.min || 1), max: Math.min(MAX_HARDWARE_ZOOM, zoom.max), hardware: true, torch }
  }
  return { min: 1, max: MAX_DIGITAL_ZOOM, hardware: false, torch }
}

export function clampZoom(z: number, range: ZoomRange) {
  return Math.min(range.max, Math.max(range.min, z))
}

/** 让摄像头自己变焦；不行就算了（界面已经显示了倍数，画面没变也不出错） */
export function applyHardwareZoom(track: MediaStreamTrack | undefined, zoom: number) {
  if (!track) return
  void track.applyConstraints({ advanced: [{ zoom } as MediaTrackConstraintSet] }).catch(() => undefined)
}

export function applyTorch(track: MediaStreamTrack | undefined, on: boolean) {
  if (!track) return
  void track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined)
}

/**
 * 按着快门往上拉多远放大多少：从按下时的倍数 base 起，往上拉 height（屏幕高度的 45%）到最大，往下拉回去变小。
 * 按比例变（每拉一样远放大一样多倍），小倍数时不会一下跳很大
 */
export function zoomForDrag(base: number, up: number, height: number, range: ZoomRange) {
  const span = Math.max(1, height)
  const t = up / span
  const target = t >= 0 ? range.max : range.min
  const z = base * Math.pow(target / base, Math.min(1, Math.abs(t)))
  return clampZoom(z, range)
}

/** 两指捏合：手指间距离变成原来的几倍，画面就放大几倍 */
export function zoomForPinch(base: number, startDistance: number, distance: number, range: ZoomRange) {
  if (startDistance <= 0) return base
  return clampZoom(base * (distance / startDistance), range)
}

/** 「1×」按钮点一下：1× → 2× → 1×；摄像头能缩到 0.5× 的从 0.5× 开始轮 */
export function nextPreset(zoom: number, range: ZoomRange) {
  const presets = [range.min < 1 ? 0.5 : null, 1, range.max >= 2 ? 2 : null].filter((p): p is number => p !== null)
  const next = presets.find((p) => p > zoom + 0.05)
  return next ?? presets[0]
}

/** 倍数的显示：1×、1.6×、2×、0.5× */
export function zoomLabel(zoom: number) {
  const rounded = Math.round(zoom * 10) / 10
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}×`
}

/**
 * 把摄像头画面画到 canvas 上：裁成 canvas 的比例（正方形就是圆形视频），再按 zoom 裁中间一块放大。
 * 录像录的是 canvas 的画面（captureStream）加原来的声音轨。
 * mirror：左右翻过来画（前置摄像头录视频消息时，录进去的和录的人在屏幕上看到的一样，像 Telegram、WhatsApp）
 */
export class ZoomFeed {
  readonly canvas: HTMLCanvasElement
  zoom = 1
  mirror = false
  private readonly ctx: CanvasRenderingContext2D | null
  private frame = 0
  private timer: number | undefined
  private readonly video: HTMLVideoElement

  constructor(video: HTMLVideoElement, width: number, height: number) {
    this.video = video
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    this.ctx = this.canvas.getContext('2d')
    // requestAnimationFrame 在后台会停；再用一个慢一点的计时器兜底，录的视频不会整段卡住
    const loop = () => {
      this.draw()
      this.frame = requestAnimationFrame(loop)
    }
    this.frame = requestAnimationFrame(loop)
    this.timer = window.setInterval(() => {
      if (document.hidden) this.draw()
    }, 100)
  }

  /** 源画面里要画的那一块（按 canvas 的比例裁中间，再按 zoom 缩小） */
  static crop(vw: number, vh: number, width: number, height: number, zoom: number) {
    const aspect = width / height
    let sw = vw
    let sh = vh
    if (vw / vh > aspect) sw = vh * aspect
    else sh = vw / aspect
    sw /= zoom
    sh /= zoom
    return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh }
  }

  draw() {
    const v = this.video
    if (!this.ctx || !v.videoWidth || !v.videoHeight) return
    const { sx, sy, sw, sh } = ZoomFeed.crop(v.videoWidth, v.videoHeight, this.canvas.width, this.canvas.height, this.zoom)
    const ctx = this.ctx
    ctx.setTransform(this.mirror ? -1 : 1, 0, 0, 1, this.mirror ? this.canvas.width : 0, 0)
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, this.canvas.width, this.canvas.height)
  }

  /** 录像用的流：canvas 的画面加上 audio 里的声音轨 */
  stream(audio: MediaStreamTrack[]): MediaStream | null {
    const capture = (this.canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream
    if (!capture) return null
    const s = capture.call(this.canvas, 30)
    audio.forEach((track) => s.addTrack(track))
    return s
  }

  stop() {
    cancelAnimationFrame(this.frame)
    window.clearInterval(this.timer)
  }
}

/** 拍照：从 video 当前画面裁出放大后的那一块（数字放大时用；摄像头自己变焦时 zoom 传 1） */
/** mirror：前置摄像头左右翻过来拍（照片和取景时看到的一样，像照镜子） */
export function snapshot(video: HTMLVideoElement, zoom: number, mirror = false): HTMLCanvasElement | null {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return null
  const { sx, sy, sw, sh } = ZoomFeed.crop(vw, vh, vw, vh, zoom)
  // 放大后的那一块拉回原来的尺寸：照片大小和不放大时一样
  const canvas = document.createElement('canvas')
  canvas.width = vw
  canvas.height = vh
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  if (mirror) ctx.setTransform(-1, 0, 0, 1, vw, 0)
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, vw, vh)
  return canvas
}

/** 两个触点之间的距离 */
export function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

interface PhotoCapturer {
  takePhoto(): Promise<Blob>
}
type PhotoCapturerClass = new (track: MediaStreamTrack) => PhotoCapturer

/**
 * 拍照：浏览器能用摄像头本身拍（安卓 Chrome 的 ImageCapture，照片是摄像头的全尺寸，比画面清楚得多）就用它，
 * 拍好后再按看到的样子裁（裁画面放大）、翻（前置摄像头）；不能（iPhone 的 Safari）就从画面里截一帧。
 * zoom：裁画面放大的倍数（摄像头自己变焦时传 1）
 */
export async function takePhoto(video: HTMLVideoElement, track: MediaStreamTrack | undefined, zoom: number, mirror: boolean,
): Promise<Blob | null> {
  const Capturer = (window as unknown as { ImageCapture?: PhotoCapturerClass }).ImageCapture
  if (Capturer && track && track.readyState === 'live') {
    try {
      const blob = await new Capturer(track).takePhoto()
      if (zoom <= 1.001 && !mirror) return blob
      const image = await createImageBitmap(blob)
      const canvas = drawPhoto(image, image.width, image.height, zoom, mirror)
      image.close()
      return await toJpeg(canvas)
    } catch {
      // 有的手机说支持、一拍就出错：退回截画面
    }
  }
  const canvas = snapshot(video, zoom, mirror)
  return canvas ? toJpeg(canvas) : null
}

function drawPhoto(image: CanvasImageSource, w: number, h: number, zoom: number, mirror: boolean) {
  const { sx, sy, sw, sh } = ZoomFeed.crop(w, h, w, h, zoom)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) {
    if (mirror) ctx.setTransform(-1, 0, 0, 1, w, 0)
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h)
  }
  return canvas
}

const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
