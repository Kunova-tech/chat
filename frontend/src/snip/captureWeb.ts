// 网页里截屏：借浏览器的「共享屏幕」抓一帧画面，马上停止共享。
// 浏览器会先弹出它自己的选择框（整个屏幕 / 窗口 / 标签页），这一步网页去不掉。

export type CaptureSupport = 'ok' | 'insecure' | 'unsupported'

/**
 * 能不能截屏：局域网 IP（http://192.168…）不是安全上下文，浏览器不给共享屏幕；
 * 手机浏览器和安卓 App 里没有这个接口
 */
export function captureSupport(): CaptureSupport {
  if (window.isSecureContext === false) return 'insecure'
  return typeof navigator.mediaDevices?.getDisplayMedia === 'function' ? 'ok' : 'unsupported'
}

/** 截图的文件名：截图-20261208-153012.png（英文界面 screenshot-…） */
export function screenshotName(prefix: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const date = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`
  const time = `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `${prefix}-${date}-${time}.png`
}

interface CaptureControllerLike {
  setFocusBehavior?(behavior: 'focus-captured-surface' | 'no-focus-change'): void
}

/** 等视频真的出了一帧画面（刚开始播放时可能还是黑的） */
function firstFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }
    if (typeof v.requestVideoFrameCallback === 'function') {
      v.requestVideoFrameCallback(() => resolve())
      // 画面一直不动的话有的浏览器不回调：最多等半秒
      window.setTimeout(resolve, 500)
    } else {
      window.setTimeout(resolve, 150)
    }
  })
}

/**
 * 截一张屏，返回 PNG 文件。用户在浏览器的选择框里取消了返回 null；别的问题（没权限、抓不到画面）抛错。
 * 一定要在点击、按键这类用户操作里调用，浏览器才会弹选择框
 */
export async function captureScreen(name: string): Promise<File | null> {
  const CaptureControllerCtor = (window as { CaptureController?: new () => CaptureControllerLike }).CaptureController
  const controller = CaptureControllerCtor ? new CaptureControllerCtor() : undefined
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'monitor', frameRate: { ideal: 5 } },
      audio: false,
      // 选别的窗口、标签页时浏览器默认会切过去；截图要留在聊天页上
      ...(controller ? { controller } : {}),
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
    } as DisplayMediaStreamOptions)
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return null
    throw e
  }
  try {
    controller?.setFocusBehavior?.('no-focus-change')
  } catch {
    // 只能在拿到画面后马上调一次，晚了会抛错：不影响截图
  }
  const video = document.createElement('video')
  try {
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()
    await firstFrame(video)
    const width = video.videoWidth
    const height = video.videoHeight
    if (!width || !height) throw new Error('no frame')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.drawImage(video, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('no image')
    return new File([blob], name, { type: 'image/png' })
  } finally {
    for (const track of stream.getTracks()) track.stop()
    video.srcObject = null
  }
}
