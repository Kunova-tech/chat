// 画聊天背景的图案（设置 → 外观 →「聊天背景」）：六套，每套浅色、夜间各一张能无缝铺开的 SVG（星空分四层，四张），放在 src/styles/wallpapers/。
// 全是自己画的线条，不用别人的图。改了图案、颜色后重新跑：node scripts/make-wallpapers.mjs
// 底色在 styles/wallpaper.css，要和这里的 waves 底色一样（海浪的每片扇形要用底色盖住后面的）
import { mkdirSync, writeFileSync } from 'node:fs'

const OUT = new URL('../src/styles/wallpapers/', import.meta.url)

// 每个小图标画在 24×24 里，只有线
const D = {
  chat:'M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5', clip:'M8 12l6-6a3 3 0 014 4l-8 8a5 5 0 01-7-7l7-7', cup:'M5 8h11v6a5 5 0 01-5 5h-1a5 5 0 01-5-5zM16 10h2a2 2 0 010 5h-2M8 5V3M12 5V3',
  bulb:'M9 17h6M10 20h4M12 3a6 6 0 00-3 11v3h6v-3a6 6 0 00-3-11z', cal:'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2', pen:'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',
  plane:'M3 11l18-8-6 18-4-7zM11 14l10-11', cam:'M3 8h4l2-3h6l2 3h4v11H3zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7z', heart:'M12 20S4 15 4 9a4 4 0 018-1 4 4 0 018 1c0 6-8 11-8 11z',
  star:'M12 3l2.6 5.8 6.4.6-4.8 4.2 1.4 6.2L12 16.5l-5.6 3.3 1.4-6.2L3 9.4l6.4-.6z', lap:'M5 5h14v10H5zM2 19h20l-2-4H4z', clock:'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l4 2',
  smile:'M12 3a9 9 0 100 18 9 9 0 000-18zM8 14a5 5 0 008 0M9 9v1M15 9v1', note:'M9 18V5l10-2v13M9 18a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0zM19 16a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z', chart:'M4 4v16h16M8 16v-4M12 16V8M16 16v-6',
  gift:'M4 9h16v4H4zM5 13v7h14v-7M12 9v11M12 9c-5 0-5-5-2-5 2 0 2 5 2 5s0-5 2-5c3 0 3 5-2 5z', cat:'M5 20V8l1-4 4 3h4l4-3 1 4v7a5 5 0 01-5 5zM9 12v1M15 12v1M11 15h2l-1 1z', leaf:'M5 19C4 9 11 4 20 4c0 9-5 16-15 15zM5 19l8-8',
  umb:'M3 12a9 9 0 0118 0zM12 12v6a2 2 0 004 0M12 3V2', folder:'M3 6h6l2 3h10v10H3z', phone:'M7 2h10v20H7zM11 19h2', rocket:'M12 2c4 3 5 8 4 13H8C7 10 8 5 12 2zM8 12l-3 4 3 1M16 12l3 4-3 1M12 7v2M10 18l2 4 2-4',
  key:'M8 8a4 4 0 108 0 4 4 0 10-8 0M12 12v9M12 17h3M12 20h2', pizza:'M3 6c6-3 12-3 18 0L12 21zM9 9v1M14 9v1M12 14v1', cloud:'M7 18a4 4 0 010-8 5 5 0 0110-1 4.5 4.5 0 010 9z'
}

let seed = 1
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const n = (v) => String(+v.toFixed(1))

/** 靠边的东西超出去的一截在对面补一份，铺开没有接缝 */
function put(w, h, x, y, r, draw) {
  let out = ''
  for (const dx of [-w, 0, w]) {
    for (const dy of [-h, 0, h]) {
      const cx = x + dx
      const cy = y + dy
      if (cx > -r && cx < w + r && cy > -r && cy < h + r) out += draw(cx, cy)
    }
  }
  return out
}

function doodle(names, count, cell, size, from) {
  seed = from
  const w = count * cell
  let out = ''
  const pool = []
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (!pool.length) {
        const mixed = [...names]
        for (let i = mixed.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1))
          ;[mixed[i], mixed[j]] = [mixed[j], mixed[i]]
        }
        pool.push(...mixed)
      }
      const x = c * cell + cell / 2 + (r % 2 ? cell / 2 : 0) + (rnd() - 0.5) * 9
      const y = r * cell + cell / 2 + (rnd() - 0.5) * 9
      const k = (size / 24) * (0.9 + rnd() * 0.25)
      const turn = Math.round((rnd() - 0.5) * 50)
      const d = D[pool.pop()]
      out += put(w, w, x, y, size, (cx, cy) =>
        `<path transform="translate(${n(cx)} ${n(cy)})rotate(${turn})scale(${k.toFixed(2)})translate(-12 -12)" d="${d}"/>`)
      const kind = Math.floor(rnd() * 4)
      out += put(w, w, x + cell / 2, y + cell / 2 - 1, 8, (fx, fy) => [
        `<circle cx="${n(fx)}" cy="${n(fy)}" r="2.2"/>`,
        `<path d="M${n(fx - 3)} ${n(fy)}h6m-3-3v6"/>`,
        `<path d="M${n(fx - 4)} ${n(fy)}q2-4 4 0t4 0"/>`,
        `<circle cx="${n(fx)}" cy="${n(fy)}" r=".6"/>`,
      ][kind])
    }
  }
  return { w, h: w, body: out }
}

/**
 * 星空（用户 2026-12-28 选的）：真实的星座、银河、月亮、远山，分四层，在 styles/wallpaper.css 里叠起来：
 * 星星平铺；月亮只有一个；银河的柔光拉满整个聊天区；远山贴着底边左右接着铺。
 *
 * 星座用星表里的坐标连，形状和天上看到的一样（北在上、东在左）。
 * stars：[赤经（小时）, 赤纬（度）, 星等（越小越亮）]；lines：按顺序连哪几颗
 */
const SKY = {
  dipper: { // 北斗七星
    stars: [[11.062, 61.75, 1.8], [11.031, 56.38, 2.3], [11.897, 53.69, 2.4], [12.257, 57.03, 3.3], [12.9, 55.96, 1.8], [13.399, 54.93, 2.2], [13.792, 49.31, 1.9]],
    lines: [[0, 1, 2, 3, 0], [3, 4, 5, 6]],
  },
  orion: { // 猎户座
    stars: [[5.919, 7.41, 0.5], [5.419, 6.35, 1.6], [5.679, -1.94, 1.8], [5.604, -1.2, 1.7], [5.533, -0.3, 2.2], [5.796, -9.67, 2.1], [5.242, -8.2, 0.1], [5.585, 9.93, 3.4]],
    lines: [[7, 0, 2, 5, 6, 4, 1, 7], [2, 3, 4]],
  },
  scorpius: { // 天蝎座
    stars: [[16.091, -19.81, 2.6], [16.006, -22.62, 2.3], [15.981, -26.11, 2.9], [16.353, -25.59, 2.9], [16.49, -26.43, 1], [16.598, -28.22, 2.8], [16.836, -34.29, 2.3],
      [16.864, -38.05, 3], [16.91, -42.36, 3.6], [17.203, -43.24, 3.3], [17.622, -43, 1.9], [17.793, -40.13, 3], [17.708, -39.03, 2.4], [17.56, -37.1, 1.6]],
    lines: [[0, 1, 2], [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]],
  },
  cassiopeia: { // 仙后座
    stars: [[0.153, 59.15, 2.3], [0.675, 56.54, 2.2], [0.945, 60.72, 2.2], [1.43, 60.24, 2.7], [1.907, 63.67, 3.4]],
    lines: [[0, 1, 2, 3, 4]],
  },
  leo: { // 狮子座
    stars: [[9.764, 23.77, 3], [9.879, 26.01, 3.9], [10.278, 23.42, 3.4], [10.333, 19.84, 2], [10.122, 16.76, 3.5], [10.14, 11.97, 1.4], [11.237, 15.43, 3.3], [11.818, 14.57, 2.1], [11.235, 20.52, 2.6]],
    lines: [[0, 1, 2, 3, 4, 5, 6, 7, 8, 3], [6, 8]],
  },
  cygnus: { // 天鹅座
    stars: [[20.69, 45.28, 1.3], [20.37, 40.26, 2.2], [19.938, 35.08, 3.9], [19.512, 27.96, 3.1], [21.216, 30.23, 3.2], [20.77, 33.97, 2.5], [19.75, 45.13, 2.9]],
    lines: [[0, 1, 2, 3], [4, 5, 1, 6]],
  },
  gemini: { // 双子座
    stars: [[7.577, 31.89, 1.6], [7.186, 30.25, 4.4], [6.732, 25.13, 3], [6.383, 22.51, 2.9], [6.248, 22.51, 3.3], [7.755, 28.03, 1.1], [7.335, 21.98, 3.5], [7.068, 20.57, 3.9], [6.629, 16.4, 1.9]],
    lines: [[5, 0, 1, 2, 3, 4], [5, 6, 7, 8]],
  },
  lyra: { // 天琴座
    stars: [[18.616, 38.78, 0], [18.746, 37.61, 4.3], [18.908, 36.9, 4.3], [18.982, 32.69, 3.2], [18.835, 33.36, 3.5]],
    lines: [[0, 1, 2, 3, 4, 1]],
  },
}

const SKY_W = 1170
const SKY_H = 1080
// 最左边 390 宽就是手机上看到的，电脑往右看是别的星座。[哪个, 中心 x, 中心 y, 最长边]
const PLACED = [
  ['dipper', 118, 96, 142], ['orion', 296, 292, 118], ['cygnus', 92, 430, 108],
  ['leo', 640, 120, 150], ['cassiopeia', 860, 330, 112], ['lyra', 520, 400, 70], ['scorpius', 1010, 150, 140], ['gemini', 690, 540, 124],
  ['leo', 250, 800, 130], ['cassiopeia', 560, 830, 100], ['dipper', 930, 800, 140],
]
// 十字形的亮星：[x, y, 大小, 金色]
const SPARKS = [
  [204, 206, 6, true], [28, 196, 5], [356, 440, 6], [222, 470, 5, true], [214, 356, 4], [470, 90, 6], [470, 250, 6, true], [760, 60, 5],
  [1120, 330, 6, true], [930, 470, 6], [420, 560, 6], [1110, 560, 5], [850, 640, 5, true], [60, 640, 6],
]
const COMETS = [[44, 250, 78], [760, 250, 90]]
const SATURNS = [[1100, 420, 11], [420, 170, 9]]

// 每种主题的颜色。milky：银河三团光 [颜色, 深浅]；hills：远山从后到前 [颜色, 深浅]
const STAR_COLORS = {
  light: {
    ink: '#6a63c9', gold: '#c98a3c', halo: 0.2, sky: 0.62, moon: 0.8, glow: 0.34,
    milky: [['#c9b8ff', 0.42], ['#b4d2ff', 0.5], ['#ffc9de', 0.45]],
    hills: [['#d9cff2', 0.75], ['#c8c3ee', 0.85], ['#b6b6e6', 0.95]],
  },
  dark: {
    ink: '#d3d8ff', gold: '#ffdf9e', halo: 0.4, sky: 0.8, moon: 0.92, glow: 0.3,
    milky: [['#8f7cf0', 0.2], ['#5f8df0', 0.2], ['#e08fd0', 0.17]],
    hills: [['#2b2566', 0.75], ['#1c1d52', 0.9], ['#0e1238', 1]],
  },
}

const svg = (w, h, body, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"${more}>${body}</svg>\n`
const fade = (id, color, stops) => `<radialGradient id="${id}">${stops.map(([at, a]) => `<stop offset="${at}" stop-color="${color}" stop-opacity="${+a.toFixed(3)}"/>`).join('')}</radialGradient>`

/** 把天上的坐标投到平面上，缩放后中心放到 (cx, cy) */
function place(stars, cx, cy, size) {
  const rad = Math.PI / 180
  const mid = (list) => (Math.min(...list) + Math.max(...list)) / 2
  const ra0 = mid(stars.map((s) => s[0] * 15)) * rad
  const dec0 = mid(stars.map((s) => s[1])) * rad
  const flat = stars.map(([hour, deg]) => {
    const ra = hour * 15 * rad - ra0
    const dec = deg * rad
    const c = Math.sin(dec0) * Math.sin(dec) + Math.cos(dec0) * Math.cos(dec) * Math.cos(ra)
    return [-Math.cos(dec) * Math.sin(ra) / c, -(Math.cos(dec0) * Math.sin(dec) - Math.sin(dec0) * Math.cos(dec) * Math.cos(ra)) / c]
  })
  const xs = flat.map((q) => q[0])
  const ys = flat.map((q) => q[1])
  const k = size / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
  return flat.map(([x, y]) => [cx + (x - mid(xs)) * k, cy + (y - mid(ys)) * k])
}

const halo = (x, y, r) => `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="url(#g)"/>`

function spark(x, y, r, color) {
  const q = r * 0.15
  const w = r * 0.8
  return `<path${color ? ` fill="${color}"` : ''} d="M${n(x)} ${n(y - r)}Q${n(x + q)} ${n(y - q)} ${n(x + w)} ${n(y)}Q${n(x + q)} ${n(y + q)} ${n(x)} ${n(y + r)}` +
    `Q${n(x - q)} ${n(y + q)} ${n(x - w)} ${n(y)}Q${n(x - q)} ${n(y - q)} ${n(x)} ${n(y - r)}z"/>`
}

/** 一个星座：连线不碰到星星，最亮的带星芒，其余越亮越大 */
function constellation([name, cx, cy, size], taken) {
  const { stars, lines } = SKY[name]
  const points = place(stars, cx, cy, size)
  taken.push(...points.map(([x, y]) => [x, y, 14]))
  let d = ''
  for (const line of lines) {
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = points[line[k - 1]]
      const [bx, by] = points[line[k]]
      const len = Math.hypot(bx - ax, by - ay)
      const gap = Math.min(5.5, len * 0.26) / len
      d += `M${n(ax + (bx - ax) * gap)} ${n(ay + (by - ay) * gap)}L${n(bx - (bx - ax) * gap)} ${n(by - (by - ay) * gap)}`
    }
  }
  const brightest = Math.min(...stars.map((s) => s[2]))
  return `<path fill="none" stroke="INK" opacity=".42" d="${d}"/>` + points.map(([x, y], i) => {
    const m = stars[i][2]
    if (m === brightest || m < 1.2) return halo(x, y, 12) + spark(x, y, 6.5)
    return halo(x, y, 6) + `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(1.2, 2.5 - m * 0.32))}"/>`
  }).join('')
}

function starrySky(c) {
  seed = 41
  // 这些地方不撒小星星：星座的星、月亮、亮星周围
  const taken = [[322, 100, 50]]
  let body = PLACED.map((one) => constellation(one, taken)).join('')
  let defs = fade('g', c.ink, [[0, c.halo], [1, 0]])
  for (const [i, [x, y, len]] of COMETS.entries()) {
    defs += `<linearGradient id="c${i}" gradientUnits="userSpaceOnUse" x1="${x}" y1="${y}" x2="${x + len}" y2="${n(y - len * 0.55)}"><stop stop-color="${c.ink}"/><stop offset="1" stop-color="${c.ink}" stop-opacity="0"/></linearGradient>`
    body += `<path fill="none" stroke="url(#c${i})" stroke-width="1.8" d="M${x} ${y}l${len} ${n(-len * 0.55)}"/>` + spark(x, y, 5)
    taken.push([x, y, 60])
  }
  for (const [x, y, r] of SATURNS) {
    body += `<g transform="translate(${x} ${y})rotate(-22)" fill="none" stroke="INK" stroke-width="1.2"><circle r="${r}"/>` +
      `<path d="M${n(-r * 0.92)} ${n(r * 0.35)}C${n(-r * 2.4)} ${n(r * 0.95)} ${n(-r * 1.6)} ${n(r * 1.15)} 0 ${n(r * 0.75)}S${n(r * 2.5)} ${n(-r * 0.55)} ${n(r * 0.95)} ${n(-r * 0.3)}"/></g>`
    taken.push([x, y, 28])
  }
  for (const [x, y, r, gold] of SPARKS) {
    body += spark(x, y, r, gold ? c.gold : '')
    taken.push([x, y, 18])
  }
  let dust = ''
  for (let i = 0; i < 520; i++) {
    const x = rnd() * SKY_W
    const y = rnd() * SKY_H
    const r = 0.4 + rnd() ** 3
    const alpha = (0.3 + rnd() * 0.55).toFixed(1)
    if (taken.some(([tx, ty, far]) => Math.hypot(tx - x, ty - y) < far)) continue
    dust += put(SKY_W, SKY_H, x, y, 2, (cx, cy) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" opacity="${alpha}"/>`)
  }
  return svg(SKY_W, SKY_H, `<defs>${defs}</defs><g fill="${c.ink}" stroke-linecap="round" opacity="${c.sky}">${dust}${body.replaceAll('INK', c.ink)}</g>`)
}

/** 银河的柔光：几团斜着排开，宽高都拉到和聊天区一样 */
function milkyWay(c) {
  const defs = c.milky.map(([color, a], i) => fade(`m${i}`, color, [[0, a], [0.45, a * 0.45], [1, 0]])).join('')
  const glow = (x, y, rx, ry, i) => `<ellipse transform="translate(${x} ${y})rotate(-38)" rx="${rx}" ry="${ry}" fill="url(#m${i})"/>`
  return svg(400, 700, `<defs>${defs}</defs>` + glow(200, 330, 430, 170, 0) + glow(70, 450, 270, 150, 1) + glow(350, 220, 250, 135, 2) +
    glow(170, 350, 180, 75, 1) + glow(265, 265, 150, 60, 0), ' preserveAspectRatio="none"')
}

function moon(c) {
  const defs = fade('m', c.gold, [[0, c.glow], [0.22, c.glow * 0.6], [0.5, c.glow * 0.2], [0.75, c.glow * 0.05], [1, 0]])
  return svg(180, 180, `<defs>${defs}</defs><circle cx="90" cy="90" r="90" fill="url(#m)"/>` +
    `<path transform="translate(90 90)rotate(-18)scale(1.9)" fill="${c.gold}" opacity="${c.moon}" d="M-.51-9.98A10 10 0 1 0 9.55 2.96A8.2 8.2 0 0 1-.51-9.98z"/>`)
}

/** 远山三层，左右能接上；最前面一层长着小松树 */
function hills(c) {
  const h = 190
  const wave = (x, times, shift) => Math.sin((2 * Math.PI * times * x) / SKY_W + shift)
  const ridges = [
    (x) => 78 + 26 * wave(x, 3, 1) + 15 * wave(x, 7, 2) + 7 * wave(x, 17, 0),
    (x) => 112 + 18 * wave(x, 4, 3.4) + 11 * wave(x, 9, 0.6) + 4 * wave(x, 23, 0),
    (x) => 148 + 11 * wave(x, 3, 5) + 6 * wave(x, 8, 1.7),
  ]
  let out = ''
  for (const [i, [color, alpha]] of c.hills.entries()) {
    let d = `M0 ${h}`
    for (let x = 0; x <= SKY_W; x += 6) d += `L${x} ${n(ridges[i](x))}`
    out += `<path fill="${color}" opacity="${alpha}" d="${d}L${SKY_W} ${h}z"/>`
  }
  seed = 88
  let trees = ''
  for (let x = 8; x < SKY_W - 8; x += 7 + rnd() * (rnd() > 0.75 ? 60 : 16)) {
    const tall = 13 + rnd() * 17
    const w = tall * 0.24
    const side = [[w * 0.62, tall * 0.36], [w * 0.5, tall * 0.32], [w * 0.55, tall * 0.32]]
    const right = side.map(([dx, dy], i) => `l${n(dx)} ${n(dy)}${i < 2 ? `h${n(-w * 0.25)}` : ''}`).join('')
    const left = side.toReversed().map(([dx, dy], i) => `l${n(dx)} ${n(-dy)}${i < 2 ? `h${n(-w * 0.25)}` : ''}`).join('')
    trees += `M${n(x)} ${n(ridges[2](x) + 3 - tall)}${right}h${n(-w * 2.34)}${left}z`
  }
  return svg(SKY_W, h, `${out}<path fill="${c.hills[2][0]}" d="${trees}"/>`)
}

/** 青海波：一排排扇形，前一排用底色盖住后一排 */
function waves() {
  const w = 120
  const h = 60
  let out = ''
  for (let row = -1; row <= 5; row++) {
    for (let c = -1; c <= 2; c++) {
      const cx = c * w + (row % 2 ? w / 2 : 0)
      const cy = (row * h) / 2 + h / 2
      out += [59, 46, 33, 20, 8].map((r, i) => `<circle cx="${cx}" cy="${cy}" r="${r}"${i ? '' : ' fill="BASE"'}/>`).join('')
    }
  }
  return { w, h, body: out }
}

function hive() {
  const w = 96
  const side = w / 2 / Math.cos(Math.PI / 6)
  const h = side * 3
  const hex = (x, y, r) => `<path d="M${[0, 1, 2, 3, 4, 5].map((i) => {
    const a = (Math.PI / 3) * i + Math.PI / 6
    return `${(x + r * Math.cos(a)).toFixed(2)} ${(y + r * Math.sin(a)).toFixed(2)}`
  }).join('L')}z"/>`
  let out = ''
  for (const [x, y] of [[0, 0], [w, 0], [w / 2, side * 1.5], [0, h], [w, h]]) out += hex(x, y, side) + hex(x, y, side * 0.66) + hex(x, y, side * 0.3)
  return { w, h: +h.toFixed(2), body: out }
}

const mix = (base, ink, t) => {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const to = rgb(ink)
  return `#${rgb(base).map((v, i) => Math.round(v + (to[i] - v) * t).toString(16).padStart(2, '0')).join('')}`
}

// ink：线的颜色 [浅色, 夜间]；alpha：线多深 [浅色, 夜间]
const PATTERNS = {
  doodle: { ...doodle(Object.keys(D), 7, 54, 31, 11), ink: ['#6e4fd8', '#a996f5'], alpha: [0.2, 0.15] },
  life: { ...doodle(['cup', 'cat', 'note', 'heart', 'pizza', 'gift', 'umb', 'smile', 'star', 'cloud', 'cam'], 6, 60, 34, 29), ink: ['#b0603e', '#e6a88e'], alpha: [0.22, 0.15] },
  leaf: { ...doodle(['leaf', 'leaf', 'leaf', 'cloud', 'leaf', 'umb', 'leaf'], 6, 58, 34, 5), ink: ['#1f7a5c', '#7ccfb0'], alpha: [0.24, 0.15] },
  waves: { ...waves(), ink: ['#3b6ea8', '#86b4e8'], alpha: [0.2, 0.16], base: ['#e2ebf6', '#0c1930'] },
  hive: { ...hive(), ink: ['#59637f', '#9fabd0'], alpha: [0.16, 0.12] },
}

mkdirSync(OUT, { recursive: true })
for (const [name, p] of Object.entries(PATTERNS)) {
  for (const [i, theme] of ['light', 'dark'].entries()) {
    // 有底色盖着的不能整张调淡（底色也会变透明），直接用调好的颜色
    const ink = p.base ? mix(p.base[i], p.ink[i], p.alpha[i]) : p.ink[i]
    const body = p.body.replaceAll('BASE', p.base?.[i] ?? 'none')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${p.w}" height="${p.h}" viewBox="0 0 ${p.w} ${p.h}" fill="none" stroke="${ink}" ` +
      `stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"><g${p.base ? '' : ` opacity="${p.alpha[i]}"`}>${body}</g></svg>\n`
    writeFileSync(new URL(`${name}-${theme}.svg`, OUT), svg)
    console.log(name, theme, `${p.w}×${p.h}`, `${(svg.length / 1024).toFixed(1)} KB`)
  }
}

for (const [theme, colors] of Object.entries(STAR_COLORS)) {
  for (const [name, draw] of Object.entries({ stars: starrySky, 'stars-milky': milkyWay, 'stars-moon': moon, 'stars-hills': hills })) {
    const file = draw(colors)
    writeFileSync(new URL(`${name}-${theme}.svg`, OUT), file)
    console.log(name, theme, `${(file.length / 1024).toFixed(1)} KB`)
  }
}
