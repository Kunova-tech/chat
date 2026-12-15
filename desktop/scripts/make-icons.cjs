// 用网页版的标志（frontend/src/ui/Logo.tsx）生成桌面版的图标：npm run icons
// 用 Electron 自带的 Chromium 把 SVG 画成各个尺寸的 PNG，再拼成 Windows 的 .ico，不用另外装工具。
//   assets/icon.ico   安装包、exe、任务栏、窗口、托盘（16 到 256 像素都有，系统按缩放挑）
//   assets/icon.png   256 像素，Windows 通知里的图
// 加 --mac（npm run icons:mac）只生成 Mac 版用的，不动上面两个：
//   assets/icon.icns            Mac 的 App 图标（Dock、访达、dmg）：深色圆角方块上放标志，照 macOS 图标的留白
//   assets/trayTemplate.png     菜单栏图标（16 像素，和 @2x 的 32 像素），只有黑色和透明：macOS 当「模板图」，自己配深浅色
// 小尺寸（32 像素以下）把描边加粗，不然缩小后「同事」那个气泡看不清。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const ASSETS = path.join(__dirname, '..', 'assets')
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]

// 和 Logo.tsx 同一个图形，往下挪 2 让它上下居中；描边用中灰，深色、浅色任务栏上都看得见
function logoSvg(size) {
  const stroke = size <= 24 ? 2.8 : size <= 48 ? 2.2 : 1.8
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#A78BFA"/>
      <stop offset="1" stop-color="#6650CB"/>
    </linearGradient>
  </defs>
  <g transform="translate(0 2)">
    <path d="M13 6h12a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-1v4l-5-4h-6a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5Z"
      fill="none" stroke="#8C94A8" stroke-width="${stroke}" stroke-linejoin="round"/>
    <path d="M7 2h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5 4v-4.2A5 5 0 0 1 2 12V7a5 5 0 0 1 5-5Z" fill="url(#g)"/>
  </g>
</svg>`
}

// Mac 的 App 图标：1024 的画布里放 824 的圆角方块（macOS 11 起的图标网格），底色是界面的深蓝 --night，标志占方块的六成
function macIconSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#A78BFA"/>
      <stop offset="1" stop-color="#6650CB"/>
    </linearGradient>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#0d1324"/>
  <g transform="translate(256 288) scale(16)">
    <path d="M13 6h12a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-1v4l-5-4h-6a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5Z"
      fill="none" stroke="#8C94A8" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M7 2h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5 4v-4.2A5 5 0 0 1 2 12V7a5 5 0 0 1 5-5Z" fill="url(#g)"/>
  </g>
</svg>`
}

// 菜单栏的模板图：同一个图形，只用黑色（macOS 只看透明度，深色菜单栏上自动变白）
function trayTemplateSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
  <g transform="translate(0 2)">
    <path d="M13 6h12a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-1v4l-5-4h-6a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5Z"
      fill="none" stroke="#000" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M7 2h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5 4v-4.2A5 5 0 0 1 2 12V7a5 5 0 0 1 5-5Z" fill="#000"/>
  </g>
</svg>`
}

/** 在隐藏的页面里把 SVG 画到 canvas 上，拿回 PNG */
async function render(win, size, svg = logoSvg(size)) {
  const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = c.height = ${size}
      c.getContext('2d').drawImage(img, 0, 0, ${size}, ${size})
      resolve(c.toDataURL('image/png'))
    }
    img.onerror = reject
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))}
  })`)
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

/** .ico 文件：6 字节文件头 + 每个尺寸 16 字节目录 + 各尺寸的 PNG 原样放进去（Vista 以后都支持） */
function toIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // 1 = 图标
  header.writeUInt16LE(images.length, 4)
  const dir = Buffer.alloc(16 * images.length)
  let offset = header.length + dir.length
  images.forEach(({ size, png }, i) => {
    const at = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, at) // 256 写成 0
    dir.writeUInt8(size >= 256 ? 0 : size, at + 1)
    dir.writeUInt8(0, at + 2)
    dir.writeUInt8(0, at + 3)
    dir.writeUInt16LE(1, at + 4)
    dir.writeUInt16LE(32, at + 6)
    dir.writeUInt32LE(png.length, at + 8)
    dir.writeUInt32LE(offset, at + 12)
    offset += png.length
  })
  return Buffer.concat([header, dir, ...images.map((i) => i.png)])
}

/** .icns 文件：'icns' + 总长度，后面每个尺寸一项：4 字节类型 + 4 字节长度（含这 8 字节）+ PNG。数字都是大端 */
function toIcns(entries) {
  const parts = entries.map(({ type, png }) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(png.length + 8, 4)
    return Buffer.concat([head, png])
  })
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4)
  return Buffer.concat([head, ...parts])
}

// icns 里每种类型要多大的图（@2x 的那几种和大一号的是同一张）
const ICNS_TYPES = [
  ['icp4', 16],
  ['icp5', 32],
  ['ic11', 32],
  ['icp6', 64],
  ['ic12', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic13', 256],
  ['ic09', 512],
  ['ic14', 512],
  ['ic10', 1024],
]

async function makeMac(win) {
  const pngs = new Map()
  for (const [, size] of ICNS_TYPES) if (!pngs.has(size)) pngs.set(size, await render(win, size, macIconSvg(size)))
  fs.writeFileSync(path.join(ASSETS, 'icon.icns'), toIcns(ICNS_TYPES.map(([type, size]) => ({ type, png: pngs.get(size) }))))
  fs.writeFileSync(path.join(ASSETS, 'trayTemplate.png'), await render(win, 16, trayTemplateSvg(16)))
  fs.writeFileSync(path.join(ASSETS, 'trayTemplate@2x.png'), await render(win, 32, trayTemplateSvg(32)))
  console.log('icon.icns 和 trayTemplate.png（@2x）已生成')
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<html><body></body></html>')
  if (process.argv.includes('--mac')) {
    await makeMac(win)
    return app.quit()
  }
  const images = []
  for (const size of ICO_SIZES) images.push({ size, png: await render(win, size) })
  fs.writeFileSync(path.join(ASSETS, 'icon.ico'), toIco(images))
  fs.writeFileSync(path.join(ASSETS, 'icon.png'), images.find((i) => i.size === 256).png)
  console.log(`icon.ico (${ICO_SIZES.join(', ')}) 和 icon.png 已生成`)
  app.quit()
})
