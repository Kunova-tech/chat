// 后台线程：把一批表情用这台设备自己的表情字体画到一张拼图上（每行 cols 个、每格 size 像素），压成图片发回去。
// 在这里画不会让页面卡住；Windows 的彩色表情字体画起来很慢，见 emojiSprites.ts

const FONT = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif'

interface Job {
  id: number
  list: string[]
  cols: number
  size: number
}

const worker = self as unknown as {
  onmessage: (e: MessageEvent<Job>) => void
  postMessage: (message: { id: number; blob?: Blob; error?: string }) => void
}

worker.onmessage = async (e) => {
  const { id, list, cols, size } = e.data
  try {
    const canvas = new OffscreenCanvas(cols * size, Math.ceil(list.length / cols) * size)
    const g = canvas.getContext('2d')
    if (!g) throw new Error('no 2d context')
    g.font = `${Math.round(size * 0.8)}px ${FONT}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    list.forEach((emoji, i) => g.fillText(emoji, (i % cols + 0.5) * size, (Math.floor(i / cols) + 0.54) * size))
    // 有的设备后台线程里拿不到表情字体，画出来是空的也不报错：第一格一点颜色都没有就当画不出来，面板退回用字
    const first = g.getImageData(0, 0, size, size).data
    let painted = false
    for (let i = 3; i < first.length && !painted; i += 4) painted = first[i] > 0
    if (!painted) throw new Error('blank')
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.92 })
    worker.postMessage({ id, blob })
  } catch (err) {
    worker.postMessage({ id, error: String(err) })
  }
}
