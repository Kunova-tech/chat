// 看不见的取屏窗口：平时什么都不开；外壳要截图时才打开那块屏的画面，拿到第一帧（RGBA）就马上关掉、交回去。
// 画面只在这里的内存里过一下，不存、不发到别处。
// 直接读帧（MediaStreamTrackProcessor），不经过 <video> 和 canvas：那样显卡进程会一直留着整屏大小的贴图。
window.feed.onGrab(async (req) => {
  if (!req) return
  let track = null
  let reader = null
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: req.source,
          minWidth: req.width,
          maxWidth: req.width,
          minHeight: req.height,
          maxHeight: req.height,
          maxFrameRate: 30,
        },
      },
    })
    track = stream.getVideoTracks()[0]
    reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
    // 屏幕一直不动也会先给一帧；一直等不到（锁屏、换显卡驱动）时关掉，下面的 read 就会结束
    const giveUp = setTimeout(() => track.stop(), 1500)
    const { value: frame } = await reader.read()
    clearTimeout(giveUp)
    if (!frame) throw new Error('no frame')
    const { width, height } = frame.visibleRect
    const data = new Uint8Array(width * height * 4)
    try {
      await frame.copyTo(data, { format: 'RGBA', layout: [{ offset: 0, stride: width * 4 }] })
    } finally {
      frame.close()
    }
    window.feed.frame(req.request, width, height, data)
  } catch {
    window.feed.frame(req.request, 0, 0, null)
  } finally {
    track?.stop()
    reader?.cancel().catch(() => undefined)
  }
})
window.feed.ready()
