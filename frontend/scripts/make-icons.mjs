// 从 public/favicon.svg 生成手机要用的 PNG 图标（装到主屏幕、PWA 安装），也生成安卓 App 的启动图标
// （mobile/android/.../res/mipmap-*）。换图标时跑一次：node scripts/make-icons.mjs
// 用 Playwright 打开浏览器把 SVG 画出来截图；Windows 上用系统自带的 Edge，不用另外下载浏览器
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(join(root, 'public/favicon.svg'), 'utf8')
const out = join(root, 'public/icons')
mkdirSync(out, { recursive: true })
const androidRes = join(root, '../mobile/android/app/src/main/res')

// 和页面深色底一样（tokens.css 的 --night）
const BACKGROUND = '#0c1628'

/**
 * path：输出到哪；size：边长；background：底色（null 是透明）；scale：图案占多大（maskable 要留安全区）；
 * shape：底色的形状（square 铺满，rounded 圆角方块，circle 圆形）
 */
const ICONS = [
  { path: join(out, 'icon-192.png'), size: 192, background: null, scale: 1 },
  { path: join(out, 'icon-512.png'), size: 512, background: null, scale: 1 },
  { path: join(out, 'maskable-512.png'), size: 512, background: BACKGROUND, scale: 0.7 },
  { path: join(out, 'apple-touch-icon.png'), size: 180, background: BACKGROUND, scale: 0.72 },
]

// 安卓启动图标：8.0 以上用 adaptive icon（深色底 values/ic_launcher_background.xml + 透明的前景），
// 前景 108dp、桌面只露中间 72dp 左右，图案缩到 0.55 才不会被圆形 / 圆角裁掉；旧系统用整张的方块和圆形
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
for (const [density, k] of Object.entries(DENSITIES)) {
  const dir = join(androidRes, `mipmap-${density}`)
  ICONS.push(
    { path: join(dir, 'ic_launcher_foreground.png'), size: 108 * k, background: null, scale: 0.55 },
    { path: join(dir, 'ic_launcher.png'), size: 48 * k, background: BACKGROUND, scale: 0.62, shape: 'rounded' },
    { path: join(dir, 'ic_launcher_round.png'), size: 48 * k, background: BACKGROUND, scale: 0.6, shape: 'circle' },
  )
}
// 安卓启动画面（drawable*/splash.png，横竖各一套）：深色底，中间小小的图标；尺寸照原来那张
for (const dir of readdirSync(androidRes).filter((d) => d.startsWith('drawable'))) {
  const file = join(androidRes, dir, 'splash.png')
  if (!existsSync(file)) continue
  const head = readFileSync(file).subarray(16, 24)
  const width = head.readUInt32BE(0)
  const height = head.readUInt32BE(4)
  ICONS.push({ path: file, size: width, height, background: BACKGROUND, scale: (Math.min(width, height) * 0.28) / width })
}

// iPhone 加到主屏幕后打开时的启动画面（apple-touch-startup-image，index.html 里按屏幕尺寸一张张列出来）：
// 深色底，正中间 96px 的 logo，和 index.html 里网页自己的加载画面一模一样大、一样位置，换过去时看不出来。
// iOS 只认尺寸完全对上的图，没有就是一片空白；新 iPhone 出来时在这里和 index.html 各加一行。
// 启动图铺满整个屏幕，网页却从状态栏下面开始（还没设 viewport-fit=cover），网页的 logo 在「屏幕减状态栏」的正中间，
// 所以启动图上的 logo 往下挪半个状态栏高（第四个数，状态栏高，单位和宽高一样是 CSS 像素），换过去时才不跳
const IPHONES = [
  [440, 956, 3, 62], // 16 Pro Max
  [430, 932, 3, 59], // 14 Pro Max、15 Plus、15 Pro Max、16 Plus
  [402, 874, 3, 62], // 16 Pro
  [393, 852, 3, 59], // 14 Pro、15、15 Pro、16
  [428, 926, 3, 47], // 12 Pro Max、13 Pro Max、14 Plus
  [390, 844, 3, 47], // 12、12 Pro、13、13 Pro、14、16e
  [375, 812, 3, 47], // X、XS、11 Pro（44）、12 mini、13 mini（50）
  [414, 896, 3, 44], // XS Max、11 Pro Max
  [414, 896, 2, 48], // XR、11
  [375, 667, 2, 20], // 8、SE 第 2、3 代
]
for (const [w, h, k, bar] of IPHONES) {
  ICONS.push({
    path: join(root, `public/splash/iphone-${w * k}x${h * k}.png`),
    size: w * k,
    height: h * k,
    background: BACKGROUND,
    scale: 96 / w,
    shiftY: (bar / 2) * k,
  })
}

// 只生成一部分：node scripts/make-icons.mjs iphone-（路径里带这几个字的才画）
const only = process.argv[2]
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
try {
  for (const icon of ICONS.filter((i) => !only || i.path.includes(only))) {
    const height = icon.height ?? icon.size
    const page = await browser.newPage({ viewport: { width: icon.size, height } })
    const inner = Math.round(icon.size * icon.scale)
    const radius = icon.shape === 'circle' ? '50%' : icon.shape === 'rounded' ? '22%' : '0'
    // 圆角、圆形的底画在 div 上，body 透明，裁掉的角是透明的
    const clipped = icon.shape === 'rounded' || icon.shape === 'circle'
    await page.setContent(
      `<html><body style="margin:0;background:${clipped ? 'transparent' : icon.background ?? 'transparent'}">` +
        `<div style="display:grid;place-items:center;width:${icon.size}px;height:${height}px;border-radius:${radius};` +
        `background:${clipped ? icon.background : 'transparent'}"><div style="width:${inner}px;height:${inner}px;transform:translateY(${icon.shiftY ?? 0}px)">${svg.replace(
          '<svg ',
          '<svg width="100%" height="100%" ',
        )}</div></div></body></html>`,
    )
    mkdirSync(dirname(icon.path), { recursive: true })
    await page.screenshot({ path: icon.path, omitBackground: icon.background === null || clipped })
    await page.close()
    console.log(icon.path.slice(root.length - 'frontend'.length))
  }
} finally {
  await browser.close()
}
