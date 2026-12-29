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
const bar = $('bar')
const opts = $('opts')
const tip = $('tip')
const emojiPanel = $('emoji')
const textEl = $('text')
const ring = $('ring')
const mag = $('mag')
const magc = $('magc')

const LABELS = {
  'zh-CN': {
    pos: '坐标', hex: '色值', copyHex: '按 Ctrl+C 复制色值',
    rect: '矩形', ellipse: '椭圆', emoji: '表情', recent: '最近用过', allEmoji: '全部表情', arrow: '箭头', pen: '画笔', mosaic: '马赛克', text: '文字',
    undo: '撤销 (Ctrl+Z)', save: '保存为图片 (Ctrl+S)', pin: '钉在桌面（图片浮在最上面，双击关掉）', scroll: '长截图（框好后滚动往下截）', ocr: '提取文字', cancel: '退出截图 (Esc)',
    chatTip: '发到聊天（放进输入框，可以再写几句一起发）',
    doneCopy: '完成，复制到剪贴板 (Enter、双击)', doneChat: '完成，放进输入框，也复制到剪贴板 (Enter、双击)',
    sizes: ['细', '中', '粗'], color: '颜色',
  },
  en: {
    pos: 'LOC', hex: 'HEX', copyHex: 'Press Ctrl+C to copy color value',
    rect: 'Rectangle', ellipse: 'Ellipse', emoji: 'Emoji', recent: 'Recent', allEmoji: 'All emoji', arrow: 'Arrow', pen: 'Pen', mosaic: 'Mosaic', text: 'Text',
    undo: 'Undo (Ctrl+Z)', save: 'Save as image (Ctrl+S)', pin: 'Pin to screen (stays on top, double-click to close)', scroll: 'Scrolling screenshot (scroll down to extend)', ocr: 'Extract text', cancel: 'Quit (Esc)',
    chatTip: 'Send to chat (opens in the message box)',
    doneCopy: 'Done, copy to clipboard (Enter, double-click)', doneChat: 'Done, put in the message box and copy (Enter, double-click)',
    sizes: ['Thin', 'Medium', 'Thick'], color: 'Color',
  },
}
// Mac 上快捷键是 ⌘Z、⌘S（按键本来就认 ⌘，这里只改提示）
if (window.snip.mac) {
  for (const labels of Object.values(LABELS)) for (const key of ['undo', 'save', 'copyHex']) labels[key] = labels[key].replace('Ctrl+', '⌘')
}
const COLORS = ['#f2384a', '#ffc53d', '#30a46c', '#3e8ef7', '#ffffff', '#1c2024'] // 和网页的图片编辑器一样
// 三档粗细（屏幕上看起来的 CSS 像素）：线宽、马赛克笔刷、字号
const STROKE = [2, 4, 7]
const BRUSH = [16, 22, 32] // 和微信一样（在微信 4.2.1 上量的），格子也是
const BLOCK = 9 // 马赛克一格多大，不跟着笔刷变
// 箭头三档（CSS 像素）：箭头多长、多宽，杆子在箭头那头多粗。尾巴是尖的。在微信 4.2.1 上量的
const ARROW = [
  { head: 11, wide: 8.5, shaft: 3.2 },
  { head: 26, wide: 21, shaft: 7.8 },
  { head: 48, wide: 37, shaft: 13.7 },
]
const EMOJI = 60 // 表情刚贴上去多大，也是照微信
const FONT = [16, 22, 30]
const FONT_FAMILY = '"Microsoft YaHei", "Segoe UI", sans-serif'
const MAG = 130 // 放大镜多大（CSS 像素）
const MAG_ZOOM = 5 // 放大几倍
const EDGE = 3 // 选区边框多粗，和 snip.html 的 #box 一样

let L = LABELS['zh-CN']
let fromChat = false
let ratio = 1 // 画面像素 ÷ CSS 像素
let loaded = false
let busy = false
let sel = null // 选区（CSS 像素）{ x, y, w, h }
let windows = [] // 这块屏上的窗口（CSS 像素，最上面的在前，最后一个是整块屏），外壳给的
let startPoint = null // 外壳告诉的、窗口出来前鼠标的位置（CSS 像素）
let hover = null // 还没选区时鼠标下面的窗口：高亮出来，单击就选中它（和微信一样）
let drag = null // 正在拖：{ kind: 'new' | 'move' | 'resize' | 'draw' | 'shape', ... }，shape 是挪一个画好的标注，或者拖它的小方块改大小（handle）
let tool = null // 选中的标注工具，null 是没选（可以移动选区）
let color = COLORS[0]
let sizeIdx = 1
let brushIdx = 1 // 马赛克笔刷是哪一档，自己记自己的，不跟着画笔的粗细变
let hex = null // 放大镜正中那个像素的颜色（#RRGGBB），还没框选时按 Ctrl+C 复制它
let at = null // 鼠标现在在哪（CSS 像素），在工具条、手柄上时是 null
let shapes = [] // 画好的标注（真实像素）。不直接改，每次换一份新的，旧的留在 past 里
let past = [] // 每画一个、挪一次之前的 shapes，撤销时一步步退回去
let active = -1 // 哪个标注（第几个）显示着改大小的小方块，-1 是没有
let current = null // 正在画的那一个
let editing = null // 正在输入文字的位置（CSS 像素）
let pix = null // 整屏打了码的画面，马赛克从这里取
let mask = null // 画马赛克用的草稿 canvas
let queued = false

const shotCtx = () => shot.getContext('2d', { willReadFrequently: true })
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi)
const W = () => window.innerWidth
// 窗口比屏幕矮 1 像素（不让 Windows 当成全屏程序），按屏幕的高度算，画面不压扁
let screenH = 0
const H = () => screenH || window.innerHeight

function rectFrom(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}
const inside = (r, p) => r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
const point = (e) => ({ x: clamp(e.clientX, 0, W()), y: clamp(e.clientY, 0, H()) })
/** 鼠标位置换成画面像素，限制在选区里（标注不画到选区外面） */
function imgPoint(p) {
  return { x: clamp(p.x, sel.x, sel.x + sel.w) * ratio, y: clamp(p.y, sel.y, sel.y + sel.h) * ratio }
}
const onUi = (t) => t instanceof Node && (bar.contains(t) || opts.contains(t) || emojiPanel.contains(t) || t === textEl || box.contains(t))

/** 鼠标下面最上层的那个窗口（选区格式） */
function windowAt(p) {
  const w = windows.find((r) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height)
  return w ? { x: w.x, y: w.y, w: Math.min(w.width, W() - w.x), h: Math.min(w.height, H() - w.y) } : null
}

// —— 挪画好的标注、改大小 ——

/** 换成新的一份标注，原来的那份留着给撤销 */
function commitShapes(next, before = shapes) {
  past.push(before)
  shapes = next
}

/** 点到线段的距离 */
function segmentDistance(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** 一段文字占的那一块（真实像素），和输入时的文字框一样大 */
function textRect(s) {
  const ctx = ink.getContext('2d')
  ctx.save()
  ctx.font = `${s.size}px ${FONT_FAMILY}`
  const lines = s.text.split('\n')
  const w = Math.max(s.size, ...lines.map((line) => ctx.measureText(line).width))
  ctx.restore()
  return { x: s.x, y: s.y, w, h: lines.length * s.size * 1.3 }
}

const GRAB = 6 // 离线多近算点到（CSS 像素）
const grown = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 })

/** 点（真实像素）是不是在这个标注上。inner：框和椭圆的里面也算 */
function hits(s, p, inner) {
  const near = GRAB * ratio + (s.width ?? 0) / 2
  if (s.type === 'text') return inside(grown(textRect(s), near), p)
  if (s.type === 'pen') return s.points.some((q, i) => segmentDistance(p, s.points[Math.max(0, i - 1)], q) <= near)
  const a = { x: s.x0, y: s.y0 }
  const b = { x: s.x1, y: s.y1 }
  if (s.type === 'arrow') return segmentDistance(p, a, b) <= near
  const r = rectFrom(a, b)
  if (s.type === 'emoji') return inside(r, p)
  if (s.type === 'rect') return inside(grown(r, near), p) && (inner || !inside(grown(r, -near), p))
  if (s.type === 'ellipse') {
    const rx = r.w / 2
    const ry = r.h / 2
    const dx = p.x - r.x - rx
    const dy = p.y - r.y - ry
    const k = Math.hypot(dx / rx, dy / ry)
    if (inner && k <= 1) return true
    // 到椭圆边上的距离（近似）
    return k > 0 && (Math.abs(k - 1) * k) / Math.hypot(dx / (rx * rx), dy / (ry * ry)) <= near
  }
  return false
}

/** 按现在拿着的工具，这个标注能不能动 */
function movable(s) {
  if (s.type === 'mosaic' || tool === 'pen' || tool === 'mosaic') return false
  return tool !== 'arrow' || s.type === 'arrow' || s.type === 'text' || s.type === 'emoji'
}

/**
 * 鼠标下能挪的标注是第几个，没有是 -1。上面的先挑，线上的比框里面的先挑。
 * 马赛克不能挪（一挪，遮住的东西就露出来了）。拿着画笔、马赛克时不挪，要能接着画；
 * 拿着箭头时框不挪，箭头常从框边上画起。没拿工具时按在框里面也能挪。
 */
function shapeAt(p) {
  if (!sel || !inside(sel, p)) return -1
  const ip = imgPoint(p)
  const on = shapes.findLastIndex((s) => movable(s) && hits(s, ip, false))
  return on >= 0 || tool ? on : shapes.findLastIndex((s) => movable(s) && hits(s, ip, true))
}

/** 挪了 dx、dy 的同一个标注 */
function moved(s, dx, dy) {
  if (s.type === 'text') return { ...s, x: s.x + dx, y: s.y + dy }
  if (s.points) return { ...s, points: s.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) }
  return { ...s, x0: s.x0 + dx, y0: s.y0 + dy, x1: s.x1 + dx, y1: s.y1 + dy }
}

const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', w: 'ew-resize', e: 'ew-resize' }

/** 改大小的小方块在哪（真实像素）：框和椭圆是四角、四边中间，表情只有四角，箭头是两头；画笔、文字没有 */
function handlesOf(s) {
  if (s.type === 'arrow') return [{ id: 'from', x: s.x0, y: s.y0 }, { id: 'to', x: s.x1, y: s.y1 }]
  if (s.type !== 'rect' && s.type !== 'ellipse' && s.type !== 'emoji') return []
  const r = rectFrom({ x: s.x0, y: s.y0 }, { x: s.x1, y: s.y1 })
  const list = []
  for (const v of ['n', '', 's']) {
    for (const h of ['w', '', 'e']) {
      // 太短的边中间不放，不然挤满了没地方按住挪
      if ((!v && !h) || (s.type === 'emoji' && (!v || !h)) || (!v && r.h < 40 * ratio) || (!h && r.w < 40 * ratio)) continue
      list.push({ id: v + h, x: r.x + (h === 'w' ? 0 : h === 'e' ? r.w : r.w / 2), y: r.y + (v === 'n' ? 0 : v === 's' ? r.h : r.h / 2) })
    }
  }
  return list
}

/** 鼠标下的小方块，没有是 null */
function handleAt(p) {
  const s = shapes[active]
  if (!s || !sel || !inside(sel, p) || !movable(s)) return null
  const ip = imgPoint(p)
  // 很小的标注：小方块的范围跟着缩小，中间留得出地方挪
  const reach = Math.min(7 * ratio, Math.max(3 * ratio, Math.max(Math.abs(s.x1 - s.x0), Math.abs(s.y1 - s.y0)) / 4))
  return handlesOf(s).find((h) => Math.abs(h.x - ip.x) <= reach && Math.abs(h.y - ip.y) <= reach)?.id ?? null
}

/** 鼠标到了哪个标注上，就给哪个显示小方块；离开它那一块就收起来 */
function trackActive(p) {
  if (handleAt(p)) return
  const before = active
  const on = shapeAt(p)
  const s = shapes[active]
  if (on >= 0) active = handlesOf(shapes[on]).length ? on : -1
  else if (s) {
    const r = grown(rectFrom({ x: s.x0, y: s.y0 }, { x: s.x1, y: s.y1 }), 12 * ratio)
    if (!movable(s) || !inside(r, { x: p.x * ratio, y: p.y * ratio })) active = -1
  }
  if (active !== before) schedule()
}

/** 按住 Shift：正方形、正圆、水平竖直或 45° 的箭头。(x0, y0) 不动，调 (x1, y1) */
function constrain(s) {
  const dx = s.x1 - s.x0
  const dy = s.y1 - s.y0
  if (s.type === 'arrow') {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
    const len = Math.hypot(dx, dy)
    return { ...s, x1: s.x0 + Math.cos(angle) * len, y1: s.y0 + Math.sin(angle) * len }
  }
  const d = Math.min(Math.abs(dx), Math.abs(dy))
  return { ...s, x1: s.x0 + Math.sign(dx) * d, y1: s.y0 + Math.sign(dy) * d }
}

/** 拖着小方块 id 走了 dx、dy 的同一个标注；对面的角、边不动 */
function resized(s, id, dx, dy, shift) {
  if (s.type === 'arrow') {
    if (id === 'to') {
      const next = { ...s, x1: s.x1 + dx, y1: s.y1 + dy }
      return shift ? constrain(next) : next
    }
    // 拖的是尾巴：先当成头来算，再换回去
    const back = { ...s, x0: s.x1, y0: s.y1, x1: s.x0 + dx, y1: s.y0 + dy }
    const n = shift ? constrain(back) : back
    return { ...s, x0: n.x1, y0: n.y1 }
  }
  const r = rectFrom({ x: s.x0, y: s.y0 }, { x: s.x1, y: s.y1 })
  const west = id.includes('w')
  const north = id.includes('n')
  if (s.type === 'emoji') {
    // 一直是正方形：对面的角不动，横竖哪边拉得多跟哪边
    const side = Math.max(8 * ratio, r.w + Math.max(west ? -dx : dx, north ? -dy : dy))
    const x = west ? r.x + r.w - side : r.x
    const y = north ? r.y + r.h - side : r.y
    return { ...s, x0: x, y0: y, x1: x + side, y1: y + side }
  }
  const next = {
    ...s,
    x0: west ? r.x + r.w : r.x,
    y0: north ? r.y + r.h : r.y,
    x1: west ? r.x + dx : r.x + r.w + (id.includes('e') ? dx : 0),
    y1: north ? r.y + dy : r.y + r.h + (id.includes('s') ? dy : 0),
  }
  return shift && id.length === 2 ? constrain(next) : next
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

/** 整屏打码的画面：每一格是那一块的平均颜色（先缩小再放大）；第一次用马赛克时才做 */
function pixelated() {
  if (pix) return pix
  const block = BLOCK * ratio
  const sw = Math.ceil(shot.width / block)
  const sh = Math.ceil(shot.height / block)
  const small = document.createElement('canvas')
  small.width = sw
  small.height = sh
  const sc = small.getContext('2d')
  // 一格不一定是整数个像素（150% 缩放是 13.5），按真的比例缩，格子才一样大；画质要高，不然只取几个点，不是平均
  sc.imageSmoothingQuality = 'high'
  // 最右、最下不满一格的先垫一层，不然是半透明的，会露出原图
  sc.drawImage(shot, 0, 0, sw, sh)
  sc.drawImage(shot, 0, 0, shot.width / block, shot.height / block)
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
    // 一整块：尾巴是尖的，越往箭头越粗（和微信一样）；太短时整个按比例缩小
    const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0)
    if (len >= 1) {
      const a = ARROW[s.size]
      const k = Math.min(ratio, len / a.head)
      const ux = (s.x1 - s.x0) / len
      const uy = (s.y1 - s.y0) / len
      // along：离箭尖多远；side：离中线多远
      const at = (along, side) => [s.x1 - ux * along - uy * side, s.y1 - uy * along + ux * side]
      const outline = [[len, 0.5 * k], [a.head * k, (a.shaft * k) / 2], [a.head * k, (a.wide * k) / 2], [0, 0]]
      ctx.beginPath()
      for (const [along, side] of outline) ctx.lineTo(...at(along, side))
      for (const [along, side] of outline.slice(0, -1).reverse()) ctx.lineTo(...at(along, -side))
      ctx.closePath()
      ctx.fill()
    }
  } else if (s.type === 'emoji') {
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(s.image, s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0)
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
  // 改大小的小方块画在压暗层上，不会进到导出的图里
  if (sel && shapes[active] && (!drag || drag.kind === 'shape')) {
    sc.fillStyle = '#8a69e8'
    sc.strokeStyle = '#fff'
    if (shapes[active].type === 'emoji') {
      const r = rectFrom({ x: shapes[active].x0, y: shapes[active].y0 }, { x: shapes[active].x1, y: shapes[active].y1 })
      sc.setLineDash([4, 3])
      sc.strokeRect(r.x / ratio, r.y / ratio, r.w / ratio, r.h / ratio)
      sc.setLineDash([])
    }
    for (const h of handlesOf(shapes[active])) {
      const p = { x: h.x / ratio, y: h.y / ratio }
      if (!inside(sel, p)) continue
      sc.fillRect(p.x - 4, p.y - 4, 8, 8)
      sc.strokeRect(p.x - 3.5, p.y - 3.5, 7, 7)
    }
  }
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
  if (!shown) return
  // 边框画在选区外面；贴着屏幕边的那一面没地方，收到里面
  const x0 = Math.max(0, shown.x - EDGE)
  const y0 = Math.max(0, shown.y - EDGE)
  const x1 = Math.min(W(), shown.x + shown.w + EDGE)
  const y1 = Math.min(H(), shown.y + shown.h + EDGE)
  Object.assign(box.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` })
  // 只是高亮着的窗口也有手柄（和微信一样），但拖不了；画了标注后选区固定，没有手柄
  box.classList.toggle('idle', !sel || drag?.kind === 'new')
  box.classList.toggle('locked', shapes.length > 0 || editing !== null)
  size.textContent = `${Math.round(shown.w * ratio)} × ${Math.round(shown.h * ratio)}`
  const above = shown.y >= 26
  Object.assign(size.style, { left: `${shown.x}px`, top: `${above ? shown.y - 24 : shown.y + 4}px` })
  if (!above) size.style.left = `${shown.x + 4}px`
}

// —— 放大镜 ——

function showMag(p) {
  const ix = clamp(Math.floor(p.x * ratio), 0, shot.width - 1)
  const iy = clamp(Math.floor(p.y * ratio), 0, shot.height - 1)
  // 画布用屏幕的真实像素，放大后的格子和十字线才清楚
  const side = Math.round(MAG * devicePixelRatio)
  if (magc.width !== side) magc.width = magc.height = side
  // 看多少个像素：单数，正中才刚好是鼠标下的那一个
  const n = Math.round((MAG * ratio) / MAG_ZOOM / 2) * 2 + 1
  const cell = side / n
  const ctx = magc.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, side, side)
  ctx.imageSmoothingEnabled = false
  // 靠近屏幕边上时只有一部分在画面里：按比例画那一部分，其余留黑
  const sx = ix - Math.floor(n / 2)
  const sy = iy - Math.floor(n / 2)
  const x0 = Math.max(0, sx)
  const y0 = Math.max(0, sy)
  const x1 = Math.min(shot.width, sx + n)
  const y1 = Math.min(shot.height, sy + n)
  if (x1 > x0 && y1 > y0) ctx.drawImage(shot, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * cell, (y0 - sy) * cell, (x1 - x0) * cell, (y1 - y0) * cell)
  // 细十字线，正中是鼠标下的像素
  const line = Math.round(2 * devicePixelRatio)
  const mid = Math.round((side - line) / 2)
  ctx.fillStyle = '#8a69e8'
  ctx.fillRect(mid, 0, line, side)
  ctx.fillRect(0, mid, side, line)
  const rgb = shotCtx().getImageData(ix, iy, 1, 1).data
  hex = `#${[rgb[0], rgb[1], rgb[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`
  $('magpos').textContent = `${ix}, ${iy}`
  $('maghex').textContent = hex
  // 有选区时 Ctrl+C 复制的是截图，不写这一句
  $('magtip').style.display = sel ? 'none' : ''
  mag.style.display = 'block'
  const mw = mag.offsetWidth
  const mh = mag.offsetHeight
  let left = p.x + 16
  let top = p.y + 16
  if (left + mw > W() - 4) left = p.x - 16 - mw
  if (top + mh > H() - 4) top = p.y - 16 - mh
  Object.assign(mag.style, { left: `${Math.max(4, left)}px`, top: `${Math.max(4, top)}px` })
}
const hideMag = () => (mag.style.display = 'none')

// —— 工具条 ——

function buildOpts() {
  opts.replaceChildren()
  if (!tool || tool === 'emoji') return
  const mosaic = tool === 'mosaic'
  L.sizes.forEach((label, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `size${i === (mosaic ? brushIdx : sizeIdx) ? ' active' : ''}`
    b.setAttribute('aria-label', label)
    b.dataset.tip = label
    const dot = document.createElement('i')
    const d = [4, 7, 11][i]
    Object.assign(dot.style, { width: `${d}px`, height: `${d}px` })
    b.append(dot)
    b.addEventListener('click', () => {
      if (mosaic) brushIdx = i
      else sizeIdx = i
      styleText()
      buildOpts()
    })
    opts.append(b)
  })
  if (!mosaic) {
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
  if (!sel || (drag && drag.kind !== 'draw' && drag.kind !== 'shape')) {
    bar.style.display = 'none'
    opts.style.display = 'none'
    emojiPanel.style.display = 'none'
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
  placeEmoji(left, top, bh)
  if (!tool || tool === 'emoji') {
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

/** 表情面板在工具条上面，放不下放下面 */
function placeEmoji(left, top, bh) {
  emojiPanel.style.display = tool === 'emoji' && emojiPanel.childElementCount ? 'flex' : 'none'
  if (tool !== 'emoji') return
  const w = emojiPanel.offsetWidth
  const h = emojiPanel.offsetHeight
  const above = top - h - 6
  const y = above >= 8 ? above : Math.min(top + bh + 6, H() - h - 8)
  Object.assign(emojiPanel.style, { left: `${clamp(left, 8, W() - w - 8)}px`, top: `${Math.max(8, y)}px` })
}

function refreshBar() {
  for (const b of bar.querySelectorAll('[data-tool]')) b.classList.toggle('active', b.dataset.tool === tool)
  $('undo').disabled = past.length === 0 && !editing
  placeBar()
}

function setTool(next) {
  commitText()
  tool = tool === next ? null : next
  active = -1
  schedule()
  buildOpts()
  refreshBar()
  updateCursor(null)
  if (tool === 'emoji') void openEmoji()
}

// —— 表情 ——

const RECENT = 'snip:emoji' // 最近用过的表情，记在本机
let emojiLoad = null
let pickedAt = 0

/** 表情图片（snip-emoji.js，3 MB 左右）：第一次点「表情」才读，不拖慢截图 */
function loadEmoji() {
  emojiLoad ??= new Promise((resolve) => {
    const script = document.createElement('script')
    script.src = 'snip-emoji.js'
    script.onload = () => resolve(new Map(window.SNIP_EMOJI))
    script.onerror = () => resolve(new Map())
    document.head.append(script)
  })
  return emojiLoad
}

function recentEmoji() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT) ?? '[]')
    return Array.isArray(list) ? list.filter((k) => typeof k === 'string').slice(0, 10) : []
  } catch {
    return []
  }
}

async function openEmoji() {
  const all = await loadEmoji()
  if (tool !== 'emoji') return
  const section = (title, keys) => {
    if (!keys.length) return []
    const p = document.createElement('p')
    p.textContent = title
    const grid = document.createElement('div')
    grid.className = 'grid'
    for (const key of keys) {
      const b = document.createElement('button')
      b.type = 'button'
      b.setAttribute('aria-label', String.fromCodePoint(...key.split('-').map((h) => parseInt(h, 16))))
      const img = document.createElement('img')
      img.alt = ''
      img.src = all.get(key)
      b.append(img)
      b.addEventListener('click', () => void pickEmoji(key, img))
      grid.append(b)
    }
    return [p, grid]
  }
  emojiPanel.replaceChildren(...section(L.recent, recentEmoji().filter((k) => all.has(k))), ...section(L.allEmoji, [...all.keys()]))
  emojiPanel.scrollTop = 0
  placeBar()
}

/** 贴在选区正中；正中已经有一个没挪开的，往右下错开一点。贴好就能挪、拉四角改大小 */
async function pickEmoji(key, img) {
  await img.decode().catch(() => undefined)
  if (tool !== 'emoji' || !sel || busy || !img.naturalWidth) return
  pickedAt = performance.now()
  try {
    localStorage.setItem(RECENT, JSON.stringify([key, ...recentEmoji().filter((k) => k !== key)].slice(0, 10)))
  } catch {
    // 记不住就算了
  }
  const side = Math.min(EMOJI, sel.w, sel.h) * ratio
  let x = (sel.x + sel.w / 2) * ratio - side / 2
  let y = (sel.y + sel.h / 2) * ratio - side / 2
  const step = 14 * ratio
  while (shapes.some((s) => s.type === 'emoji' && Math.abs(s.x0 - x) < 2 && Math.abs(s.y0 - y) < 2) && x + side + step <= (sel.x + sel.w) * ratio && y + side + step <= (sel.y + sel.h) * ratio) {
    x += step
    y += step
  }
  commitShapes([...shapes, { type: 'emoji', image: img, x0: x, y0: y, x1: x + side, y1: y + side }])
  setTool(null)
  active = shapes.length - 1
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
    commitShapes([...shapes, { type: 'text', x: editing.x * ratio, y: editing.y * ratio, text: value, color, size: fontCss() * ratio }])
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
  if (p) trackActive(p)
  const handle = p && handleAt(p)
  // 正在写的字：按住虚线框的边也能挪（按下时先写好，再跟着鼠标走）
  const t = editing && textEl.value.trim() ? textEl.getBoundingClientRect() : null
  const onText = t && p && inside(grown({ x: t.x, y: t.y, w: t.width, h: t.height }, GRAB), p)
  if (handle) c = CURSORS[handle] ?? 'pointer'
  else if (p && (onText || shapeAt(p) >= 0)) c = 'move'
  else if (sel && p && inside(sel, p)) c = tool === 'text' ? 'text' : tool === 'mosaic' ? 'none' : tool === 'emoji' ? 'default' : tool ? 'crosshair' : shapes.length ? 'default' : 'move'
  else if (sel && (tool || shapes.length)) c = 'default'
  document.body.style.cursor = c
  placeRing()
}

/** 马赛克的鼠标是一个圆圈，和笔刷一样大：圈到哪里就涂到哪里（像橡皮擦）。涂出选区时停在边上，和真的涂到的地方一样 */
function placeRing() {
  const on = tool === 'mosaic' && sel && at && (drag ? drag.kind === 'draw' : inside(sel, at))
  ring.style.display = on ? 'block' : 'none'
  if (!on) return
  const p = imgPoint(at)
  Object.assign(ring.style, { left: `${p.x / ratio}px`, top: `${p.y / ratio}px`, width: `${BRUSH[brushIdx]}px`, height: `${BRUSH[brushIdx]}px` })
}

// 鼠标去了别的屏幕，圆圈不留在这里
document.documentElement.addEventListener('pointerleave', () => {
  if (drag) return
  at = null
  placeRing()
})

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
  if (e.button !== 0 || !loaded || busy || onUi(e.target)) return
  hideTip()
  const p = point(e)
  const wasEditing = editing !== null
  commitText()
  const handle = handleAt(p)
  const grabbed = handle ? active : shapeAt(p)
  if (grabbed >= 0) {
    e.preventDefault()
    drag = { kind: 'shape', index: grabbed, handle, start: p, before: shapes, moving: false }
  } else if (wasEditing && tool !== 'text') {
    return
  } else if (sel && tool === 'emoji') {
    // 点了面板外面：收起表情面板
    setTool(null)
    return
  } else if (sel && tool && inside(sel, p)) {
    if (tool === 'text') {
      e.preventDefault()
      openText(p)
      return
    }
    const ip = imgPoint(p)
    if (tool === 'pen' || tool === 'mosaic') {
      current = { type: tool, points: [ip], color, width: (tool === 'mosaic' ? BRUSH[brushIdx] : STROKE[sizeIdx]) * ratio }
    } else {
      current = { type: tool, x0: ip.x, y0: ip.y, x1: ip.x, y1: ip.y, color, width: STROKE[sizeIdx] * ratio, size: sizeIdx }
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
  if (!loaded) return
  const p = point(e)
  const overUi = onUi(e.target) && !drag
  at = overUi ? null : p
  placeRing()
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
  } else if (drag.kind === 'shape') {
    // 手抖一下不算挪
    if (!drag.moving && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 3) return
    drag.moving = true
    // 抓着的那一点不出选区，标注就不会整个挪丢
    const from = imgPoint(drag.start)
    const to = imgPoint(p)
    const s = drag.before[drag.index]
    const dx = to.x - from.x
    const dy = to.y - from.y
    shapes = drag.before.with(drag.index, drag.handle ? resized(s, drag.handle, dx, dy, e.shiftKey) : moved(s, dx, dy))
  } else if (drag.kind === 'draw' && current) {
    const ip = imgPoint(p)
    if (current.points) {
      const last = current.points[current.points.length - 1]
      if (Math.hypot(ip.x - last.x, ip.y - last.y) >= 1) current.points.push(ip)
    } else {
      current.x1 = ip.x
      current.y1 = ip.y
      if (e.shiftKey) current = constrain(current)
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
  if (!drag) return
  const kind = drag.kind
  const clickedWindow = drag.window ?? null
  if (kind === 'shape' && drag.moving) {
    // 缩得快没了的不算，回到原来的大小
    if (drag.handle && !meaningful(shapes[drag.index])) shapes = drag.before
    else commitShapes(shapes, drag.before)
  }
  drag = null
  if (kind === 'new' && sel && (sel.w < 4 || sel.h < 4)) {
    // 只点了一下：选中鼠标下面的那个窗口；没有窗口信息就不算选区
    sel = clickedWindow ? { ...clickedWindow } : null
  }
  if (kind === 'draw' && current) {
    if (meaningful(current)) {
      commitShapes([...shapes, current])
      // 刚画好的马上能改大小
      active = handlesOf(current).length ? shapes.length - 1 : -1
    }
    current = null
  }
  hideMag()
  updateCursor(point(e))
  refreshBar()
  schedule()
})

// 双击选区：完成（和微信一样）
window.addEventListener('dblclick', (e) => {
  // 选表情时连点了两下，第二下落在选区上的不算
  if (sel && !tool && !onUi(e.target) && inside(sel, point(e)) && performance.now() - pickedAt > 600) finish('copy')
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
    past = []
    active = -1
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
  else if (ctrl && key === 'c' && hex && !busy) {
    // 还没框选：复制鼠标下的色值，截图就退出（和微信一样）
    e.preventDefault()
    busy = true
    window.snip.copyColor(hex)
  } else if (ctrl && key === 's' && sel) {
    e.preventDefault()
    finish('save')
  } else if (ctrl && key === 'z') undo()
})

function undo() {
  if (editing) return closeText()
  // 正拖着时不撤销，松手再说
  if (drag || !past.length) return
  shapes = past.pop()
  active = -1
  refreshBar()
  updateCursor(at)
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

for (const panel of [bar, opts, emojiPanel]) {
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
  $('magposLabel').textContent = L.pos
  $('maghexLabel').textContent = L.hex
  $('magtip').textContent = L.copyHex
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
}

/** 外壳给的窗口位置，去掉不对的 */
function validRects(list) {
  return Array.isArray(list)
    ? list.filter((r) => r && [r.x, r.y, r.width, r.height].every((n) => typeof n === 'number' && Number.isFinite(n)))
    : []
}

// 窗口已经（透明地）显示了：画两帧，告诉外壳可以变不透明
window.snip.onShown(() => requestAnimationFrame(() => requestAnimationFrame(() => window.snip.painted())))

// 显示以后才问到的全部窗口的大块：换上，鼠标下现在亮着的框不动，鼠标一动按新的算
window.snip.onWindows((list) => {
  const next = validRects(list)
  if (next.length) windows = next
})

// 先到的：语言、窗口位置、画面多大（紧接着是画面，画好了窗口才显示）
window.snip.onInit((data) => {
  if (!data || !data.width || !data.height) return window.snip.cancel()
  L = LABELS[data.lang] ?? LABELS['zh-CN']
  fromChat = data.fromChat === true
  // 这台电脑编不出文字识别的小程序时不显示「提取文字」
  $('ocr').style.display = data.ocr === true ? '' : 'none'
  windows = validRects(data.windows)
  screenH = Number.isFinite(data.screenHeight) && data.screenHeight > 0 ? data.screenHeight : 0
  document.documentElement.style.setProperty('--screen-h', screenH ? `${screenH}px` : '100vh')
  const c = data.cursor
  startPoint = c && Number.isFinite(c.x) && Number.isFinite(c.y) ? { x: c.x, y: c.y } : null
  ratio = data.width / window.innerWidth
  applyLabels()
})

window.snip.onImage((data) => {
  if (!data || !(data.bitmap instanceof Uint8Array) || !data.width || !data.height) return window.snip.cancel()
  L = LABELS[data.lang] ?? L
  fromChat = data.fromChat === true
  applyLabels()
  // 一直开着的画面给的已经是 RGBA；现截的是 Windows 的 BGRA，换成 canvas 要的 RGBA
  let pixels
  if (data.rgba === true) pixels = new Uint8ClampedArray(data.bitmap.buffer, data.bitmap.byteOffset, data.bitmap.length)
  else {
    pixels = new Uint8ClampedArray(data.bitmap.length)
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = data.bitmap[i + 2]
      pixels[i + 1] = data.bitmap[i + 1]
      pixels[i + 2] = data.bitmap[i]
      pixels[i + 3] = 255
    }
  }
  shot.width = data.width
  shot.height = data.height
  shotCtx().putImageData(new ImageData(pixels, data.width, data.height), 0, 0)
  ink.width = data.width
  ink.height = data.height
  ratio = data.width / window.innerWidth
  loaded = true
  // 第一帧就和鼠标动过以后一样：鼠标下的窗口亮着、有放大镜（不会先整屏暗、再亮一块，像闪了一下）
  if (startPoint && !sel) {
    hover = windowAt(startPoint)
    updateCursor(startPoint)
    showMag(startPoint)
  }
  render()
  // 画面放好了：外壳先把窗口完全透明地显示出来（藏着的窗口不画），等这边真的画到屏幕上（两帧）再变不透明，不会先看到黑的、旧的
  window.snip.drawn()
})
