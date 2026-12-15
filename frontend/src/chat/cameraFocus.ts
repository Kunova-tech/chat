/**
 * 点画面对焦（相机弹窗）：浏览器让网页指定对焦点的（安卓 Chrome 的很多手机）才有，
 * 用的是 track 的 pointsOfInterest 加 focusMode。iPhone 的 Safari 不给网页这个能力，那里摄像头自己一直自动对焦。
 */

interface FocusCapabilities {
  focusMode?: string[]
}

/** 这个摄像头能不能点一下对焦 */
export function canFocusAt(track: MediaStreamTrack | undefined): boolean {
  if (!track?.getCapabilities) return false
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() as Record<string, boolean> | undefined
  if (!supported?.pointsOfInterest) return false
  const modes = (track.getCapabilities() as FocusCapabilities).focusMode ?? []
  return modes.includes('single-shot') || modes.includes('continuous')
}

/**
 * 点在屏幕上的位置换成摄像头画面里的位置（0–1，左上是 0,0）。
 * 画面是 object-fit: cover 铺满 box 的（裁掉了两边或上下），可能左右翻（前置摄像头）、按中心放大了 zoom 倍（裁画面放大）。
 * 点在画面外（被裁掉的地方不会，box 外面会）返回 null
 */
export function focusPoint(
  box: { left: number; top: number; width: number; height: number },
  video: { width: number; height: number },
  options: { mirrored: boolean; zoom: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (!box.width || !box.height || !video.width || !video.height) return null
  let px = (clientX - box.left) / box.width
  let py = (clientY - box.top) / box.height
  if (px < 0 || px > 1 || py < 0 || py > 1) return null
  // 放大是以中心放大的：屏幕上离中心的距离除以倍数
  px = 0.5 + (px - 0.5) / options.zoom
  py = 0.5 + (py - 0.5) / options.zoom
  if (options.mirrored) px = 1 - px
  // cover：画面按较大的比例铺满，多出来的两边（或上下）裁掉
  const scale = Math.max(box.width / video.width, box.height / video.height)
  const shownW = (box.width / scale) / video.width
  const shownH = (box.height / scale) / video.height
  return {
    x: clamp01((1 - shownW) / 2 + px * shownW),
    y: clamp01((1 - shownH) / 2 + py * shownH),
  }
}

/** 让摄像头对准这一点（不行就算了：有的手机说能、其实不理） */
export function focusAt(track: MediaStreamTrack | undefined, point: { x: number; y: number }) {
  if (!track) return
  const modes = ((track.getCapabilities?.() ?? {}) as FocusCapabilities).focusMode ?? []
  const focusMode = modes.includes('single-shot') ? 'single-shot' : 'continuous'
  void track.applyConstraints({ advanced: [{ pointsOfInterest: [point], focusMode } as MediaTrackConstraintSet] })
    .catch(() => undefined)
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/**
 * 一打开就让摄像头一直自动对焦：安卓 Chrome 有的手机默认对焦是固定的，近处、远处都糊。
 * 不支持的浏览器（iPhone 的 Safari 本来就一直自动对焦）什么都不做
 */
export function autoFocus(track: MediaStreamTrack | undefined) {
  if (!track?.getCapabilities) return
  const modes = (track.getCapabilities() as FocusCapabilities).focusMode ?? []
  if (!modes.includes('continuous')) return
  void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined)
}
