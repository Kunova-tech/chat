// 画聊天背景的图案（设置 → 外观 →「聊天背景」）：办公涂鸦、星空两套，每套浅色、夜间各一份能无缝铺开的 SVG（星空分四层，四张），放在 src/styles/wallpapers/。
// 全是自己画的线条，不用别人的图。改了图案、颜色后重新跑：node scripts/make-wallpapers.mjs
// 办公涂鸦的底色在 styles/wallpaper.css 也写了一份，要一样（图案要用底色盖住后面的线）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { big, mid, small, tiny } from './wallpaper/doodles.mjs'

const OUT = new URL('../src/styles/wallpapers/', import.meta.url)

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

/** 办公涂鸦：图案在 wallpaper/doodles.mjs，位置在 wallpaper/doodle-layout.json（pack-doodles.mjs 排的）。每个图案只写一遍，用 <use> 摆 */
function office() {
  const w = 600
  const h = 660
  const layout = JSON.parse(readFileSync(new URL('./wallpaper/doodle-layout.json', import.meta.url), 'utf8'))
  const reach = (name) => (name in big ? 95 : name in mid ? 60 : name in small ? 30 : 14)
  const defs = Object.entries({ ...big, ...mid, ...small, ...tiny }).map(([name, draw]) => `<g id="${name}">${draw}</g>`).join('')
  const body = layout.map(([name, x, y, turn, k]) => put(w, h, x, y, reach(name), (cx, cy) =>
    `<use href="#${name}" transform="translate(${cx} ${cy})rotate(${turn})${k === 1 ? '' : `scale(${k})`}"/>`)).join('')
  return { w, h, body: `<defs>${defs}</defs>${body}` }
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

mkdirSync(OUT, { recursive: true })
// 办公涂鸦的颜色：base 底色，ink 线
const DOODLE_COLORS = {
  light: { base: '#e5e4f9', ink: '#d0c9f3' },
  dark: { base: '#0d1529', ink: '#282b4c' },
}
for (const [theme, { base, ink }] of Object.entries(DOODLE_COLORS)) {
  const { w, h, body } = office()
  const file = svg(w, h, body.replaceAll('INK', ink),
    ` fill="${base}" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"`)
  writeFileSync(new URL(`doodle-${theme}.svg`, OUT), file)
  console.log('doodle', theme, `${(file.length / 1024).toFixed(1)} KB`)
}

for (const [theme, colors] of Object.entries(STAR_COLORS)) {
  for (const [name, draw] of Object.entries({ stars: starrySky, 'stars-milky': milkyWay, 'stars-moon': moon, 'stars-hills': hills })) {
    const file = draw(colors)
    writeFileSync(new URL(`${name}-${theme}.svg`, OUT), file)
    console.log(name, theme, `${(file.length / 1024).toFixed(1)} KB`)
  }
}
