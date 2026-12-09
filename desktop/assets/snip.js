// 截图的框选窗口（像微信的 Alt+A）：整块屏冻住的画面上拖出一块（或单击选中鼠标下的窗口），拖边角调整、拖中间移动，
// 直接在上面画矩形、椭圆、箭头、画笔、马赛克、文字，然后「完成」（复制）、「发到聊天」、「保存」、「钉在桌面」、「长截图」、「提取文字」或退出。
// 文字全用 textContent 填，不拼 HTML。
// 坐标：鼠标、选区是窗口的 CSS 像素；画面和标注是屏幕的真实像素（差一个缩放比 ratio），标注存真实像素，导出时不用再换算。
const $ = (id) => document.getElementById(id)
const shot = $('shot')
const ink = $('ink')
const shade = $('shade')
const box = $('box')
const size = $('size')
const hint = $('hint')
const bar = $('bar')
const opts = $('opts')
const tip = $('tip')
const textEl = $('text')
const mag = $('mag')
const magc = $('magc')

const LABELS = {
  'zh-CN': {
    hint: '单击选中窗口，或按住鼠标拖出要截的区域 · Esc 退出',
    rect: '矩形', ellipse: '椭圆', arrow: '箭头', pen: '画笔', mosaic: '马赛克', text: '文字',
    undo: '撤销 (Ctrl+Z)', save: '保存为图片 (Ctrl+S)', pin: '钉在桌面（图片浮在最上面，双击关掉）', scroll: '长截图（框好后滚动往下截）', ocr: '提取文字', cancel: '退出截图 (Esc)',
    chat: '发到聊天', chatTip: '在聊天输入框里打开，可以再写几句一起发',
    done: '完成', doneCopy: '复制到剪贴板 (Enter、双击)', doneChat: '放进输入框，也复制到剪贴板 (Enter、双击)',
    sizes: ['细', '中', '粗'], color: '颜色',
  },
  en: {
    hint: 'Click a window, or drag to select an area · Esc to quit',
    rect: 'Rectangle', ellipse: 'Ellipse', arrow: 'Arrow', pen: 'Pen', mosaic: 'Mosaic', text: 'Text',
    undo: 'Undo (Ctrl+Z)', save: 'Save as image (Ctrl+S)', pin: 'Pin to screen (stays on top, double-click to close)', scroll: 'Scrolling screenshot (scroll down to extend)', ocr: 'Extract text', cancel: 'Quit (Esc)',
    chat: 'Send to chat', chatTip: 'Open it in the chat box to add a message',
    done: 'Done', doneCopy: 'Copy to clipboard (Enter, double-click)', doneChat: 'Put in the message box and copy (Enter, double-click)',
    sizes: ['Thin', 'Medium', 'Thick'], color: 'Color',
  },
}
const COLORS = ['#f2384a', '#ffc53d', '#30a46c', '#3e8ef7', '#ffffff', '#1c2024'] // 和网页的图片编辑器一样
// 三档粗细（屏幕上看起来的 CSS 像素）：线宽、马赛克笔刷、字号
const STROKE = [2, 4, 7]
const BRUSH = [14, 24, 40]
const FONT = [16, 22, 30]
const FONT_FAMILY = '"Microsoft YaHei", "Segoe UI", sans-serif'
const MAG_SRC = 20 // 放大镜看鼠标周围多大一块（CSS 像素）

let L = LABELS['zh-CN']
let fromChat = false
let ratio = 1 // 画面像素 ÷ CSS 像素
let loaded = false
let busy = false
let sel = null // 选区（CSS 像素）{ x, y, w, h }
let windows = [] // 这块屏上的窗口（CSS 像素，最上面的在前，最后一个是整块屏），外壳给的
let live = false // 外壳给了窗口位置、画面还没到：已经能压暗、框窗口，还不能框选
let early = null // 画面到之前按下的鼠标：{ start, end }（end 为空是还按着）
let lastMove = null // 鼠标最后在哪（窗口里面的各块晚到时，按这里重新高亮）
let hover = null // 还没选区时鼠标下面的窗口：高亮出来，单击就选中它（和微信一样）
let drag = null // 正在拖：{ kind: 'new' | 'move' | 'resize' | 'draw', ... }
let tool = null // 选中的标注工具，null 是没选（可以移动选区）
let color = COLORS[0]
let sizeIdx = 1
let shapes = [] // 画好的标注（真实像素）
let current = null // 正在画的那一个
let editing = null // 正在输入文字的位置（CSS 像素）
let pix = null // 整屏打了码的画面，马赛克从这里取
let mask = null // 画马赛克用的草稿 canvas
let queued = false

const shotCtx = () => shot.getContext('2d', { willReadFrequently: true })
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)
const W = () => window.innerWidth
const H = () => window.innerHeight

function rectFrom(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}
const inside = (r, p) => r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
const point = (e) => ({ x: clamp(e.clientX, 0, W()), y: clamp(e.clientY, 0, H()) })
/** 鼠标位置换成画面像素，限制在选区里（标注不画到选区外面） */
function imgPoint(p) {
  return { x: clamp(p.x, sel.x, sel.x + sel.w) * ratio, y: clamp(p.y, sel.y, sel.y + sel.h) * ratio }
}
const onUi = (t) => t instanceof Node && (bar.contains(t) || opts.contains(t) || t === textEl || box.contains(t))

/** 鼠标下面最上层的那个窗口（选区格式） */
function windowAt(p) {
  const w = windows.find((r) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height)
  return w ? { x: w.x, y: w.y, w: Math.min(w.width, W() - w.x), h: Math.min(w.height, H() - w.y) } : null
}

// —— 画 ——

function schedule() {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    render()
  })
}

/** 整屏打码的画面：先缩小再放大，一格一格的；第一次用马赛克时才做 */
function pixelated() {
  if (pix) return pix
  const block = Math.max(6, Math.round(10 * ratio))
  const sw = Math.ceil(shot.width / block)
  const sh = Math.ceil(shot.height / block)
  const small = document.createElement('canvas')
  small.width = sw
  small.height = sh
  small.getContext('2d').drawImage(shot, 0, 0, sw, sh)
  pix = document.createElement('canvas')
  pix.width = shot.width
  pix.height = shot.height
  const ctx = pix.getContext('2d')
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(small, 0, 0, sw, sh, 0, 0, sw * block, sh * block)
  return pix
}

function strokePath(ctx, points) {
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  if (points.length === 1) ctx.lineTo(points[0].x + 0.1, points[0].y)
  for (const p of points.slice(1)) ctx.lineTo(p.x, p.y)
  ctx.stroke()
}

function drawShape(ctx, s) {
  ctx.save()
  ctx.strokeStyle = s.color
  ctx.fillStyle = s.color
  ctx.lineWidth = s.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (s.type === 'rect') {
    const r = rectFrom({ x: s.x0, y: s.y0 }, { x: s.x1, y: s.y1 })
    ctx.lineJoin = 'miter'
    ctx.strokeRect(r.x, r.y, r.w, r.h)
  } else if (s.type === 'ellipse') {
    ctx.beginPath()
    ctx.ellipse((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, Math.abs(s.x1 - s.x0) / 2, Math.abs(s.y1 - s.y0) / 2, 0, 0, Math.PI * 2)
    ctx.stroke()
  } else if (s.type === 'arrow') {
    // 线 + 实心箭头，箭头大小跟着粗细走
    const dx = s.x1 - s.x0
    const dy = s.y1 - s.y0
    const len = Math.hypot(dx, dy)
    if (len >= 1) {
      const ux = dx / len
      const uy = dy / len
      const head = Math.min(len, Math.max(12 * ratio, s.width * 4.5))
      const half = head * 0.42
      const bx = s.x1 - ux * head
      const by = s.y1 - uy * head
      ctx.beginPath()
      ctx.moveTo(s.x0, s.y0)
      ctx.lineTo(s.x1 - ux * head * 0.6, s.y1 - uy * head * 0.6)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(s.x1, s.y1)
      ctx.lineTo(bx - uy * half, by + ux * half)
      ctx.lineTo(bx + uy * half, by - ux * half)
      ctx.closePath()
      ctx.fill()
    }
  } else if (s.type === 'pen') {
    strokePath(ctx, s.points)
  } else if (s.type === 'mosaic') {
    // 笔刷走过的地方换成打码的画面：草稿上画出笔迹，只留笔迹里的打码画面，再贴上去
    const xs = s.points.map((p) => p.x)
    const ys = s.points.map((p) => p.y)
    const pad = s.width / 2 + 2
    const bx = Math.max(0, Math.floor(Math.min(...xs) - pad))
    const by = Math.max(0, Math.floor(Math.min(...ys) - pad))
    const bw = Math.min(shot.width, Math.ceil(Math.max(...xs) + pad)) - bx
    const bh = Math.min(shot.height, Math.ceil(Math.max(...ys) + pad)) - by
    if (bw > 0 && bh > 0) {
      if (!mask) {
        mask = document.createElement('canvas')
        mask.width = shot.width
        mask.height = shot.height
      }
      const m = mask.getContext('2d')
      m.clearRect(bx, by, bw, bh)
      m.globalCompositeOperation = 'source-over'
      m.strokeStyle = '#000'
      m.lineWidth = s.width
      m.lineCap = 'round'
      m.lineJoin = 'round'
      strokePath(m, s.points)
      m.globalCompositeOperation = 'source-in'
      m.drawImage(pixelated(), bx, by, bw, bh, bx, by, bw, bh)
      m.globalCompositeOperation = 'source-over'
      ctx.drawImage(mask, bx, by, bw, bh, bx, by, bw, bh)
    }
  } else if (s.type === 'text') {
    ctx.font = `${s.size}px ${FONT_FAMILY}`
    ctx.textBaseline = 'top'
    const lh = s.size * 1.3
    s.text.split('\n').forEach((line, i) => ctx.fillText(line, s.x, s.y + i * lh + (lh - s.size) / 2))
  }
  ctx.restore()
}

function render() {
  // 压暗层：整屏半透明黑，选区挖空
  shade.width = W()
  shade.height = H()
  const sc = shade.getContext('2d')
  sc.fillStyle = 'rgba(0, 0, 0, 0.45)'
  sc.fillRect(0, 0, W(), H())
  const shown = sel ?? (drag ? null : hover)
  if (shown) sc.clearRect(shown.x, shown.y, shown.w, shown.h)
  // 标注：只画在选区里
  const ic = ink.getContext('2d')
  ic.clearRect(0, 0, ink.width, ink.height)
  if (sel) {
    ic.save()
    ic.beginPath()
    ic.rect(sel.x * ratio, sel.y * ratio, sel.w * ratio, sel.h * ratio)
    ic.clip()
    for (const s of shapes) drawShape(ic, s)
    if (current) drawShape(ic, current)
    ic.restore()
  }
  // 选区框、手柄（画了标注后选区就固定了，和微信一样）、像素大小
  box.style.display = shown ? 'block' : 'none'
  size.style.display = shown ? 'block' : 'none'
  hint.style.display = sel || drag ? 'none' : 'block'
  if (!shown) return
  Object.assign(box.style, { left: `${shown.x}px`, top: `${shown.y}px`, width: `${shown.w}px`, height: `${shown.h}px` })
  // 只是高亮着的窗口没有手柄；画了标注后选区固定，也没有
  box.classList.toggle('locked', !sel || shapes.length > 0 || editing !== null || drag?.kind === 'new')
  size.textContent = `${Math.round(shown.w * ratio)} × ${Math.round(shown.h * ratio)}`
  const above = shown.y >= 26
  Object.assign(size.style, { left: `${shown.x}px`, top: `${above ? shown.y - 24 : shown.y + 4}px` })
  if (!above) size.style.left = `${shown.x + 4}px`
}

// —— 放大镜 ——

function showMag(p) {
  const ix = clamp(Math.floor(p.x * ratio), 0, shot.width - 1)
  const iy = clamp(Math.floor(p.y * ratio), 0, shot.height - 1)
  const n = Math.max(8, Math.round(MAG_SRC * ratio))
  const cell = 120 / n
  const ctx = magc.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, 120, 120)
  ctx.imageSmoothingEnabled = false
  // 靠近屏幕边上时只有一部分在画面里：按比例画那一部分，其余留黑
  const sx = ix - Math.floor(n / 2)
  const sy = iy - Math.floor(n / 2)
  const x0 = Math.max(0, sx)
  const y0 = Math.max(0, sy)
  const x1 = Math.min(shot.width, sx + n)
  const y1 = Math.min(shot.height, sy + n)
  if (x1 > x0 && y1 > y0) ctx.drawImage(shot, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * cell, (y0 - sy) * cell, (x1 - x0) * cell, (y1 - y0) * cell)
  // 十字线，正中那一格是鼠标下的像素
  const c = Math.floor(n / 2) * cell
  ctx.fillStyle = 'rgba(138, 105, 232, 0.45)'
  ctx.fillRect(c, 0, cell, 120)
  ctx.fillRect(0, c, 120, cell)
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1
  ctx.strokeRect(c + 0.5, c + 0.5, cell - 1, cell - 1)
  const [r, g, b] = shotCtx().getImageData(ix, iy, 1, 1).data
  $('magpos').textContent = `${ix}, ${iy}`
  $('magrgb').textContent = `RGB(${r}, ${g}, ${b})`
  $('magswatch').style.background = `rgb(${r}, ${g}, ${b})`
  mag.style.display = 'block'
  const mw = mag.offsetWidth
  const mh = mag.offsetHeight
  let left = p.x + 20
  let top = p.y + 20
  if (left + mw > W() - 4) left = p.x - 20 - mw
  if (top + mh > H() - 4) top = p.y - 20 - mh
  Object.assign(mag.style, { left: `${Math.max(4, left)}px`, top: `${Math.max(4, top)}px` })
}
const hideMag = () => (mag.style.display = 'none')

// —— 工具条 ——

function buildOpts() {
  opts.replaceChildren()
  if (!tool) return
  L.sizes.forEach((label, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `size${i === sizeIdx ? ' active' : ''}`
    b.setAttribute('aria-label', label)
    b.dataset.tip = label
    const dot = document.createElement('i')
    const d = [4, 7, 11][i]
    Object.assign(dot.style, { width: `${d}px`, height: `${d}px` })
    b.append(dot)
    b.addEventListener('click', () => {
      sizeIdx = i
      styleText()
      buildOpts()
    })
    opts.append(b)
  })
  if (tool !== 'mosaic') {
    const sep = document.createElement('span')
    sep.className = 'sep'
    opts.append(sep)
    for (const c of COLORS) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `color${c === color ? ' active' : ''}`
      b.setAttribute('aria-label', `${L.color} ${c}`)
      const sw = document.createElement('i')
      sw.style.background = c
      b.append(sw)
      b.addEventListener('click', () => {
        color = c
        styleText()
        buildOpts()
      })
      opts.append(b)
    }
  }
}

/** 工具条放在选区右下角下面；下面放不下放上面，都放不下放到选区里面。粗细颜色那一条紧挨着它 */
function placeBar() {
  if (!sel || (drag && drag.kind !== 'draw')) {
    bar.style.display = 'none'
    opts.style.display = 'none'
    return
  }
  bar.style.display = 'flex'
  const bw = bar.offsetWidth
  const bh = bar.offsetHeight
  const left = clamp(sel.x + sel.w - bw, 8, W() - bw - 8)
  let top = sel.y + sel.h + 8
  let below = true
  if (top + bh > H() - 8) {
    top = sel.y - bh - 8
    below = false
    if (top < 8) top = clamp(sel.y + sel.h - bh - 8, 8, H() - bh - 8)
  }
  Object.assign(bar.style, { left: `${left}px`, top: `${top}px` })
  if (!tool) {
    opts.style.display = 'none'
    return
  }
  opts.style.display = 'flex'
  const oh = opts.offsetHeight
  const ow = opts.offsetWidth
  let otop = below ? top + bh + 6 : top - oh - 6
  if (otop + oh > H() - 8 || otop < 8) otop = below ? top - oh - 6 : top + bh + 6
  Object.assign(opts.style, { left: `${clamp(left, 8, W() - ow - 8)}px`, top: `${otop}px` })
}

function refreshBar() {
  for (const b of bar.querySelectorAll('[data-tool]')) b.classList.toggle('active', b.dataset.tool === tool)
  $('undo').disabled = shapes.length === 0 && !editing
  placeBar()
}

function setTool(next) {
  commitText()
  tool = tool === next ? null : next
  buildOpts()
  refreshBar()
  updateCursor(null)
}

// —— 文字 ——

const fontCss = () => FONT[sizeIdx]

function styleText() {
  Object.assign(textEl.style, { color, fontSize: `${fontCss()}px` })
  fitText()
}

function fitText() {
  textEl.style.width = '0px'
  textEl.style.height = '0px'
  textEl.style.width = `${Math.max(textEl.scrollWidth + 2, fontCss())}px`
  textEl.style.height = `${textEl.scrollHeight}px`
}

function openText(p) {
  editing = { x: p.x, y: p.y }
  textEl.value = ''
  Object.assign(textEl.style, { display: 'block', left: `${p.x}px`, top: `${p.y}px` })
  styleText()
  // 等这次按下鼠标的默认处理过去再拿焦点，不然焦点又被抢走
  setTimeout(() => textEl.focus(), 0)
  refreshBar()
  schedule()
}

function commitText() {
  if (!editing) return
  const value = textEl.value.replace(/\s+$/, '')
  if (value.trim()) {
    shapes.push({ type: 'text', x: editing.x * ratio, y: editing.y * ratio, text: value, color, size: fontCss() * ratio })
  }
  closeText()
}

function closeText() {
  editing = null
  textEl.style.display = 'none'
  textEl.blur()
  refreshBar()
  schedule()
}

textEl.addEventListener('input', fitText)
textEl.addEventListener('keydown', (e) => {
  e.stopPropagation()
  if (e.key === 'Escape') {
    e.preventDefault()
    closeText()
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    commitText()
  }
})

// —— 鼠标 ——

function updateCursor(p) {
  let c = 'crosshair'
  if (sel && p && inside(sel, p)) c = tool === 'text' ? 'text' : tool ? 'crosshair' : shapes.length ? 'default' : 'move'
  else if (sel && (tool || shapes.length)) c = 'default'
  document.body.style.cursor = c
}

function capture(e) {
  try {
    document.body.setPointerCapture(e.pointerId)
  } catch {
    // 拖到窗口外面也收得到松手，拿不到就算了
  }
}

for (const h of box.querySelectorAll('.h')) {
  h.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !sel || busy) return
    e.stopPropagation()
    drag = { kind: 'resize', handle: h.dataset.h, orig: { ...sel } }
    capture(e)
    placeBar()
  })
}

window.addEventListener('pointerdown', (e) => {
  // 画面还没到（截屏要 0.5–1 秒）：先记下来，画面到了照样算
  if (!loaded && live && e.button === 0) early = { start: point(e), end: null }
  if (e.button !== 0 || !loaded || busy || onUi(e.target)) return
  hideTip()
  const p = point(e)
  if (editing) {
    commitText()
    if (tool !== 'text') return
  }
  if (sel && tool && inside(sel, p)) {
    if (tool === 'text') {
      e.preventDefault()
      openText(p)
      return
    }
    const ip = imgPoint(p)
    if (tool === 'pen' || tool === 'mosaic') {
      current = { type: tool, points: [ip], color, width: (tool === 'mosaic' ? BRUSH : STROKE)[sizeIdx] * ratio }
    } else {
      current = { type: tool, x0: ip.x, y0: ip.y, x1: ip.x, y1: ip.y, color, width: STROKE[sizeIdx] * ratio }
    }
    drag = { kind: 'draw' }
  } else if (sel && !tool && !shapes.length && inside(sel, p)) {
    drag = { kind: 'move', start: p, orig: { ...sel } }
  } else if (!sel || (!tool && !shapes.length)) {
    // 重新拖一块：原来的选区不要了
    drag = { kind: 'new', start: p, window: sel ? null : windowAt(p) }
    sel = { x: p.x, y: p.y, w: 0, h: 0 }
  } else {
    return
  }
  capture(e)
  refreshBar()
  schedule()
})

window.addEventListener('pointermove', (e) => {
  if (!loaded) {
    if (!live) return
    // 画面还没到：已经能高亮鼠标下面的窗口
    lastMove = point(e)
    hover = windowAt(lastMove)
    schedule()
    return
  }
  const p = point(e)
  const overUi = onUi(e.target) && !drag
  lastMove = overUi ? null : p
  if (!drag) {
    updateCursor(p)
    if (!sel && !overUi) {
      showMag(p)
      const next = windowAt(p)
      if (next !== hover) {
        hover = next
        schedule()
      }
    } else hideMag()
    return
  }
  if (drag.kind === 'new') {
    sel = rectFrom(drag.start, p)
    showMag(p)
  } else if (drag.kind === 'move') {
    const o = drag.orig
    sel = { ...o, x: clamp(o.x + p.x - drag.start.x, 0, W() - o.w), y: clamp(o.y + p.y - drag.start.y, 0, H() - o.h) }
  } else if (drag.kind === 'resize') {
    const o = drag.orig
    let x0 = o.x
    let y0 = o.y
    let x1 = o.x + o.w
    let y1 = o.y + o.h
    if (drag.handle.includes('w')) x0 = p.x
    if (drag.handle.includes('e')) x1 = p.x
    if (drag.handle.includes('n')) y0 = p.y
    if (drag.handle.includes('s')) y1 = p.y
    sel = rectFrom({ x: x0, y: y0 }, { x: x1, y: y1 })
    showMag(p)
  } else if (drag.kind === 'draw' && current) {
    const ip = imgPoint(p)
    if (current.points) {
      const last = current.points[current.points.length - 1]
      if (Math.hypot(ip.x - last.x, ip.y - last.y) >= 1) current.points.push(ip)
    } else {
      current.x1 = ip.x
      current.y1 = ip.y
      // 按住 Shift：正方形、正圆、水平竖直或 45° 的箭头
      if (e.shiftKey) {
        const dx = current.x1 - current.x0
        const dy = current.y1 - current.y0
        if (current.type === 'arrow') {
          const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
          const len = Math.hypot(dx, dy)
          current.x1 = current.x0 + Math.cos(angle) * len
          current.y1 = current.y0 + Math.sin(angle) * len
        } else {
          const d = Math.min(Math.abs(dx), Math.abs(dy))
          current.x1 = current.x0 + Math.sign(dx) * d
          current.y1 = current.y0 + Math.sign(dy) * d
        }
      }
    }
  }
  schedule()
})

/** 画得太小的（手抖点了一下）不算 */
function meaningful(s) {
  const min = 3 * ratio
  if (s.type === 'pen' || s.type === 'mosaic') return s.points.length > 0
  if (s.type === 'arrow') return Math.hypot(s.x1 - s.x0, s.y1 - s.y0) >= min * 2
  return Math.abs(s.x1 - s.x0) >= min && Math.abs(s.y1 - s.y0) >= min
}

window.addEventListener('pointerup', (e) => {
  if (!loaded && early && !early.end) early.end = point(e)
  if (!drag) return
  const kind = drag.kind
  const clickedWindow = drag.window ?? null
  drag = null
  if (kind === 'new' && sel && (sel.w < 4 || sel.h < 4)) {
    // 只点了一下：选中鼠标下面的那个窗口；没有窗口信息就不算选区
    sel = clickedWindow ? { ...clickedWindow } : null
  }
  if (kind === 'draw' && current) {
    if (meaningful(current)) shapes.push(current)
    current = null
  }
  hideMag()
  updateCursor(point(e))
  refreshBar()
  schedule()
})

// 双击选区：完成（和微信一样）
window.addEventListener('dblclick', (e) => {
  if (sel && !tool && !onUi(e.target) && inside(sel, point(e))) finish('copy')
})

// 右键：有选区就清掉（标注一起清），重新框；没有就退出（和微信一样）
window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  if (busy) return
  if (sel) {
    closeText()
    sel = null
    hover = windowAt(point(e))
    shapes = []
    current = null
    drag = null
    tool = null
    buildOpts()
    refreshBar()
    updateCursor(point(e))
    schedule()
  } else {
    window.snip.cancel()
  }
})

window.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (e.key === 'Escape') window.snip.cancel()
  else if (e.key === 'Enter' && sel) {
    e.preventDefault()
    finish('copy')
  } else if (ctrl && key === 'c' && sel) finish('copy')
  else if (ctrl && key === 's' && sel) {
    e.preventDefault()
    finish('save')
  } else if (ctrl && key === 'z') undo()
})

function undo() {
  if (editing) return closeText()
  shapes.pop()
  refreshBar()
  updateCursor(null)
  schedule()
}

/** 把选区连同标注裁出来，变成 PNG 交给外壳 */
function finish(action) {
  commitText()
  if (!sel || busy || sel.w < 1 || sel.h < 1) return
  busy = true
  render()
  const sx = Math.round(sel.x * ratio)
  const sy = Math.round(sel.y * ratio)
  const sw = Math.max(1, Math.min(shot.width - sx, Math.round(sel.w * ratio)))
  const sh = Math.max(1, Math.min(shot.height - sy, Math.round(sel.h * ratio)))
  const out = document.createElement('canvas')
  out.width = sw
  out.height = sh
  const ctx = out.getContext('2d')
  ctx.drawImage(shot, sx, sy, sw, sh, 0, 0, sw, sh)
  ctx.drawImage(ink, sx, sy, sw, sh, 0, 0, sw, sh)
  out.toBlob((blob) => {
    if (!blob) {
      busy = false
      return
    }
    const rect = { x: sel.x, y: sel.y, width: sel.w, height: sel.h }
    void blob.arrayBuffer().then((buffer) => window.snip.finish(action, new Uint8Array(buffer), rect))
  }, 'image/png')
}

// —— 提示（系统的 title 提示会被置顶的截图窗口盖住，自己画一个） ——

function showTip(target) {
  const text = target.dataset.tip
  if (!text) return
  tip.textContent = text
  tip.style.display = 'block'
  const r = target.getBoundingClientRect()
  const tw = tip.offsetWidth
  const th = tip.offsetHeight
  let top = r.top - th - 6
  if (top < 4) top = r.bottom + 6
  Object.assign(tip.style, { left: `${clamp(r.left + r.width / 2 - tw / 2, 4, W() - tw - 4)}px`, top: `${top}px` })
}
const hideTip = () => (tip.style.display = 'none')

for (const panel of [bar, opts]) {
  // 点按钮不抢键盘焦点：回车、Ctrl+Z 这些快捷键照常有效
  panel.addEventListener('mousedown', (e) => e.preventDefault())
  panel.addEventListener('pointerover', (e) => {
    const b = e.target instanceof Element ? e.target.closest('button') : null
    if (b) showTip(b)
    else hideTip()
  })
  panel.addEventListener('pointerleave', hideTip)
}

for (const b of bar.querySelectorAll('[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool))
$('undo').addEventListener('click', undo)
$('save').addEventListener('click', () => finish('save'))
$('pin').addEventListener('click', () => finish('pin'))
$('scroll').addEventListener('click', () => finish('scroll'))
$('ocr').addEventListener('click', () => finish('ocr'))
$('cancel').addEventListener('click', () => window.snip.cancel())
$('chat').addEventListener('click', () => finish('chat'))
$('done').addEventListener('click', () => finish('copy'))

function applyLabels() {
  document.documentElement.lang = L === LABELS.en ? 'en' : 'zh-CN'
  hint.textContent = L.hint
  const label = (el, text) => {
    el.setAttribute('aria-label', text)
    el.dataset.tip = text
  }
  for (const b of bar.querySelectorAll('[data-tool]')) label(b, L[b.dataset.tool])
  label($('undo'), L.undo)
  label($('save'), L.save)
  label($('pin'), L.pin)
  label($('scroll'), L.scroll)
  label($('ocr'), L.ocr)
  label($('cancel'), L.cancel)
  label($('chat'), L.chatTip)
  label($('done'), fromChat ? L.doneChat : L.doneCopy)
  $('chatLabel').textContent = L.chat
  $('doneLabel').textContent = L.done
}

/** 外壳给的窗口位置，去掉不对的 */
function validRects(list) {
  return Array.isArray(list)
    ? list.filter((r) => r && [r.x, r.y, r.width, r.height].every((n) => typeof n === 'number' && Number.isFinite(n)))
    : []
}

// 窗口里面的各块（地址栏下面的网页、侧边栏、按钮）比整个窗口晚到：换上，鼠标停着的地方马上按新的高亮
window.snip.onWindows?.((list) => {
  const next = validRects(list)
  if (!next.length) return
  windows = next
  if ((loaded || live) && !sel && !drag && lastMove) {
    hover = windowAt(lastMove)
    schedule()
  }
})

// 先到的：语言、窗口位置、画面多大。框选窗口这时显示出来（透明，下面是真的屏幕），压暗、框窗口马上就有
window.snip.onInit((data) => {
  if (!data || !data.width || !data.height) return window.snip.cancel()
  L = LABELS[data.lang] ?? LABELS['zh-CN']
  fromChat = data.fromChat === true
  // 这台电脑编不出文字识别的小程序时不显示「提取文字」
  $('ocr').style.display = data.ocr === true ? '' : 'none'
  windows = validRects(data.windows)
  ratio = data.width / window.innerWidth
  applyLabels()
  live = true
  render()
})

/** 画面到之前就点了、拖了：照样选中那个窗口、那一块；还按着就接着拖 */
function applyEarly() {
  if (!early || sel) return
  const { start, end } = early
  early = null
  if (!end) {
    drag = { kind: 'new', start, window: windowAt(start) }
    sel = { x: start.x, y: start.y, w: 0, h: 0 }
    return
  }
  const w = Math.abs(end.x - start.x)
  const h = Math.abs(end.y - start.y)
  if (w < 4 || h < 4) {
    const clicked = windowAt(start)
    sel = clicked ? { ...clicked } : null
  } else sel = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w, h }
}

window.snip.onImage((data) => {
  if (!data || !(data.bitmap instanceof Uint8Array) || !data.width || !data.height) return window.snip.cancel()
  L = LABELS[data.lang] ?? L
  fromChat = data.fromChat === true
  applyLabels()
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
  shotCtx().putImageData(new ImageData(pixels, data.width, data.height), 0, 0)
  ink.width = data.width
  ink.height = data.height
  ratio = data.width / window.innerWidth
  loaded = true
  applyEarly()
  refreshBar()
  render()
})
