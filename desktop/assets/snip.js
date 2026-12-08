// 截图的框选窗口：整块屏冻住的画面上拖出一块，选「发到聊天」「复制」或取消。
// 文字全用 textContent 填，不拼 HTML。坐标：鼠标是窗口的 CSS 像素，画面是屏幕的真实像素，差一个缩放比。
const $ = (id) => document.getElementById(id)
const shot = $('shot')
const shade = $('shade')
const box = $('box')
const size = $('size')
const bar = $('bar')
let ratio = 1 // 画面像素 ÷ CSS 像素
let start = null // 正在拖：起点
let sel = null // 选好的区域（CSS 像素）{ x, y, w, h }
let busy = false

function rectFrom(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

/** 压暗层：整屏半透明黑，选中的地方挖空 */
function drawShade(r) {
  const w = window.innerWidth
  const h = window.innerHeight
  shade.width = w
  shade.height = h
  const ctx = shade.getContext('2d')
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.fillRect(0, 0, w, h)
  if (r) ctx.clearRect(r.x, r.y, r.w, r.h)
  box.style.display = r ? 'block' : 'none'
  size.style.display = r ? 'block' : 'none'
  if (!r) return
  Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` })
  size.textContent = `${Math.round(r.w * ratio)} × ${Math.round(r.h * ratio)}`
  Object.assign(size.style, { left: `${r.x}px`, top: `${Math.max(0, r.y - 24)}px` })
}

/** 工具条放在选区右下角下面，放不下就放到选区里面 */
function placeBar(r) {
  bar.style.display = 'flex'
  const bw = bar.offsetWidth
  const bh = bar.offsetHeight
  const left = Math.min(Math.max(8, r.x + r.w - bw), window.innerWidth - bw - 8)
  let top = r.y + r.h + 8
  if (top + bh > window.innerHeight - 8) top = Math.max(8, r.y + r.h - bh - 8)
  Object.assign(bar.style, { left: `${left}px`, top: `${top}px` })
  $('chat').focus()
}

function point(e) {
  return { x: Math.min(Math.max(e.clientX, 0), window.innerWidth), y: Math.min(Math.max(e.clientY, 0), window.innerHeight) }
}

/** 把选中的那块从整屏画面里裁出来，变成 PNG 交给外壳 */
function finish(action) {
  if (!sel || busy) return
  busy = true
  const sx = Math.round(sel.x * ratio)
  const sy = Math.round(sel.y * ratio)
  const sw = Math.max(1, Math.min(shot.width - sx, Math.round(sel.w * ratio)))
  const shh = Math.max(1, Math.min(shot.height - sy, Math.round(sel.h * ratio)))
  const out = document.createElement('canvas')
  out.width = sw
  out.height = shh
  out.getContext('2d').drawImage(shot, sx, sy, sw, shh, 0, 0, sw, shh)
  out.toBlob((blob) => {
    if (!blob) {
      busy = false
      return
    }
    void blob.arrayBuffer().then((buffer) => window.snip.finish(action, new Uint8Array(buffer)))
  }, 'image/png')
}

window.snip.onImage((data) => {
  if (!data || !(data.bitmap instanceof Uint8Array) || !data.width || !data.height) return window.snip.cancel()
  document.documentElement.lang = data.labels.lang
  $('hint').textContent = data.labels.hint
  $('chat').textContent = data.labels.chat
  $('copy').textContent = data.labels.copy
  $('cancel').textContent = data.labels.cancel
  // 外壳给的是 Windows 的 BGRA 原始像素，换成 canvas 要的 RGBA
  const pixels = new Uint8ClampedArray(data.bitmap.length)
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = data.bitmap[i + 2]
    pixels[i + 1] = data.bitmap[i + 1]
    pixels[i + 2] = data.bitmap[i]
    pixels[i + 3] = 255
  }
  shot.width = data.width
  shot.height = data.height
  shot.getContext('2d').putImageData(new ImageData(pixels, data.width, data.height), 0, 0)
  ratio = data.width / window.innerWidth
  drawShade(null)
})

const onBar = (target) => target instanceof Node && bar.contains(target)

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || onBar(e.target) || busy) return
  // 重新拖一块：原来的选区不要了
  start = point(e)
  sel = null
  bar.style.display = 'none'
  $('hint').style.display = 'none'
  try {
    document.body.setPointerCapture(e.pointerId)
  } catch {
    // 拖到窗口外面也收得到松手，拿不到就算了
  }
})

window.addEventListener('pointermove', (e) => {
  if (!start) return
  drawShade(rectFrom(start, point(e)))
})

window.addEventListener('pointerup', (e) => {
  if (!start) return
  const r = rectFrom(start, point(e))
  start = null
  // 只点了一下：不算选区
  if (r.w < 4 || r.h < 4) {
    drawShade(null)
    return
  }
  sel = r
  drawShade(sel)
  placeBar(sel)
})

// 双击选区：直接发到聊天
window.addEventListener('dblclick', (e) => {
  if (sel && !onBar(e.target)) finish('chat')
})

// 右键：有选区就先清掉选区，没有就退出（和微信一样）
window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  if (sel) {
    sel = null
    bar.style.display = 'none'
    drawShade(null)
  } else {
    window.snip.cancel()
  }
})

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.snip.cancel()
  else if (e.key === 'Enter' && sel && e.target === document.body) finish('chat')
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && sel) finish('copy')
})

$('chat').addEventListener('click', () => finish('chat'))
$('copy').addEventListener('click', () => finish('copy'))
$('cancel').addEventListener('click', () => window.snip.cancel())
