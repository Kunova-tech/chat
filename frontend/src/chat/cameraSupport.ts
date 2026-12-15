// 相机弹窗、圆形视频消息共用的：摄像头能不能用、出了什么问题、圆形视频录多大

export type CameraProblem = 'insecure' | 'unsupported' | 'denied' | 'no_camera' | 'failed' | 'empty'

/** 圆形视频消息：最长 60 秒，480×480、约 1 Mbps（60 秒约 8 MB） */
export const MAX_ROUND_MS = 60_000
export const ROUND_SIZE = 480
export const ROUND_BITS = 1_000_000

/** 摄像头能不能用：和麦克风一样，只在 https 或 localhost 下有 */
export function cameraSupport(): 'ok' | 'insecure' | 'unsupported' {
  if (window.isSecureContext === false) return 'insecure'
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported'
  return 'ok'
}

export function problemOf(e: unknown): CameraProblem {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no_camera'
  return 'failed'
}

/** 能不能把画面画到 canvas 上再录（数字放大、圆形视频都靠它） */
export function canvasRecording() {
  return typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype
}
