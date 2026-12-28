// 画聊天背景的图案（设置 → 外观 →「聊天背景」）：六套，每套浅色、夜间各一张能无缝铺开的 SVG，放在 src/styles/wallpapers/。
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

const CONSTELLATIONS = [
  [50, 60, [[0, 0], [38, 18], [66, 4], [98, 34], [88, 74]]],
  [250, 210, [[0, 30], [34, 0], [74, 22], [60, 64], [14, 66], [0, 30]]],
  [60, 290, [[0, 0], [30, 34], [72, 30], [104, 62]]],
  [290, 50, [[0, 0], [28, 26], [62, 12]]],
]

function stars() {
  seed = 77
  const w = 420
  let dots = ''
  let lines = ''
  for (let i = 0; i < 70; i++) {
    const r = 0.5 + rnd() * 1.1
    dots += put(w, w, rnd() * w, rnd() * w, r, (x, y) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}"/>`)
  }
  for (const [ox, oy, points] of CONSTELLATIONS) {
    lines += `<path d="M${points.map(([x, y]) => `${ox + x} ${oy + y}`).join('L')}"/>`
    dots += points.map(([x, y]) => `<circle cx="${ox + x}" cy="${oy + y}" r="2.6"/>`).join('')
  }
  return { w, h: w, body: `<g stroke-width=".9">${lines}</g><g fill="INK" stroke="none">${dots}</g>` }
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
  stars: { ...stars(), ink: ['#4a5fc0', '#c3ccff'], alpha: [0.42, 0.42] },
  waves: { ...waves(), ink: ['#3b6ea8', '#86b4e8'], alpha: [0.2, 0.16], base: ['#e2ebf6', '#0c1930'] },
  hive: { ...hive(), ink: ['#59637f', '#9fabd0'], alpha: [0.16, 0.12] },
}

mkdirSync(OUT, { recursive: true })
for (const [name, p] of Object.entries(PATTERNS)) {
  for (const [i, theme] of ['light', 'dark'].entries()) {
    // 有底色盖着的不能整张调淡（底色也会变透明），直接用调好的颜色
    const ink = p.base ? mix(p.base[i], p.ink[i], p.alpha[i]) : p.ink[i]
    const body = p.body.replaceAll('INK', ink).replaceAll('BASE', p.base?.[i] ?? 'none')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${p.w}" height="${p.h}" viewBox="0 0 ${p.w} ${p.h}" fill="none" stroke="${ink}" ` +
      `stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"><g${p.base ? '' : ` opacity="${p.alpha[i]}"`}>${body}</g></svg>\n`
    writeFileSync(new URL(`${name}-${theme}.svg`, OUT), svg)
    console.log(name, theme, `${p.w}×${p.h}`, `${(svg.length / 1024).toFixed(1)} KB`)
  }
}
