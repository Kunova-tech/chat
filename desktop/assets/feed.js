// 看不见的屏幕画面窗口：每块屏开一路画面（最多每秒 10 帧，屏幕不变时不出新帧），外壳要截图时把最新一帧画到 canvas 上交回去（RGBA）。
// 画面只在这里的内存里，不存、不发到别处。
const streams = new Map() // display.id → { video, stream }

function closeAll() {
  for (const { video, stream } of streams.values()) {
    for (const track of stream.getTracks()) track.stop()
    video.srcObject = null
  }
  streams.clear()
}

window.feed.onOpen(async (list) => {
  closeAll()
  if (!Array.isArray(list)) return
  for (const s of list) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: s.id,
            minWidth: s.width,
            maxWidth: s.width,
            minHeight: s.height,
            maxHeight: s.height,
            maxFrameRate: 10,
          },
        },
      })
      const video = document.createElement('video')
      video.muted = true
      video.srcObject = stream
      await video.play()
      const entry = { video, stream, at: Date.now(), waiters: [] }
      // 记下最新一帧是什么时候截的（有截屏时间就用它，比到这里的时间准）；有人在等新的一帧就叫醒它
      const onFrame = (now, meta) => {
        const captured = meta && Number.isFinite(meta.captureTime) ? meta.captureTime : now
        entry.at = Date.now() - (performance.now() - captured)
        for (const wake of entry.waiters.splice(0)) wake()
        if (streams.get(s.key) === entry) video.requestVideoFrameCallback(onFrame)
      }
      video.requestVideoFrameCallback(onFrame)
      streams.set(s.key, entry)
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (streams.get(s.key)?.stream === stream) streams.delete(s.key)
          window.feed.live(s.key, false)
        })
      }
      window.feed.live(s.key, true)
    } catch {
      window.feed.live(s.key, false)
    }
  }
})

const canvas = document.createElement('canvas')

window.feed.onGrab((req) => {
  const entry = req && streams.get(req.key)
  if (!entry || !entry.video.videoWidth) return window.feed.frame(req?.request ?? 0, 0, 0, null)
  // 要的是某个时刻以后截的画面（刚关掉的截图窗口还在之前的画面里）：等下一帧。
  // 屏幕不动时 Windows 不出新帧，等 0.15 秒还没有就是没变，用最新的
  const after = Number(req.after) || 0
  if (entry.at >= after) return send(req, entry)
  let sent = false
  const go = () => {
    if (sent) return
    sent = true
    send(req, entry)
  }
  entry.waiters.push(go)
  setTimeout(go, 150)
})

function send(req, entry) {
  const { video } = entry
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(video, 0, 0)
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  window.feed.frame(req.request, canvas.width, canvas.height, new Uint8Array(data.buffer))
}
