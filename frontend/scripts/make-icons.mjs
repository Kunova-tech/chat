// 从 public/favicon.svg 生成手机要用的 PNG 图标（装到主屏幕、PWA 安装）。换图标时跑一次：node scripts/make-icons.mjs
// 用 Playwright 打开浏览器把 SVG 画出来截图；Windows 上用系统自带的 Edge，不用另外下载浏览器
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(join(root, 'public/favicon.svg'), 'utf8')
const out = join(root, 'public/icons')
mkdirSync(out, { recursive: true })

// 和页面深色底一样（tokens.css 的 --night）
const BACKGROUND = '#0c1628'

/** name：文件名；size：边长；background：底色（null 是透明）；scale：图案占多大（maskable 要留安全区） */
const ICONS = [
  { name: 'icon-192.png', size: 192, background: null, scale: 1 },
  { name: 'icon-512.png', size: 512, background: null, scale: 1 },
  { name: 'maskable-512.png', size: 512, background: BACKGROUND, scale: 0.7 },
  { name: 'apple-touch-icon.png', size: 180, background: BACKGROUND, scale: 0.72 },
  // iPhone App 的图标（mobile/ios）：1024 像素、不能透明，系统自己切圆角
  { name: 'AppIcon-512@2x.png', size: 1024, background: BACKGROUND, scale: 0.72, dir: '../mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset' },
]

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
try {
  for (const icon of ICONS) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } })
    const inner = Math.round(icon.size * icon.scale)
    await page.setContent(
      `<html><body style="margin:0;display:grid;place-items:center;width:${icon.size}px;height:${icon.size}px;` +
        `background:${icon.background ?? 'transparent'}"><div style="width:${inner}px;height:${inner}px">${svg.replace(
          '<svg ',
          '<svg width="100%" height="100%" ',
        )}</div></body></html>`,
    )
    const dir = icon.dir ? join(root, icon.dir) : out
    await page.screenshot({ path: join(dir, icon.name), omitBackground: icon.background === null })
    await page.close()
    console.log(icon.dir ? `${icon.dir}/${icon.name}` : `public/icons/${icon.name}`)
  }
} finally {
  await browser.close()
}
