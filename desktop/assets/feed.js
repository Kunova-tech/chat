// 看不见的屏幕画面窗口：每块屏开一路画面（最多每秒 5 帧），外壳要截图时把最新一帧画到 canvas 上交回去（RGBA）。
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
            maxFrameRate: 5,
          },
        },
      })
      const video = document.createElement('video')
      video.muted = true
      video.srcObject = stream
      await video.play()
      streams.set(s.key, { video, stream })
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
  const { video } = entry
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(video, 0, 0)
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  window.feed.frame(req.request, canvas.width, canvas.height, new Uint8Array(data.buffer))
})
