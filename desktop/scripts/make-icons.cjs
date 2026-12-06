// 用网页版的标志（frontend/src/ui/Logo.tsx）生成桌面版的图标：npm run icons
// 用 Electron 自带的 Chromium 把 SVG 画成各个尺寸的 PNG，再拼成 Windows 的 .ico，不用另外装工具。
//   assets/icon.ico   安装包、exe、任务栏、窗口、托盘（16 到 256 像素都有，系统按缩放挑）
//   assets/icon.png   256 像素，Windows 通知里的图
//   frontend/public/icon-192.png、icon-512.png   网页版「安装为应用」用的图标（vite.config.ts 的 manifest）
// 小尺寸（32 像素以下）把描边加粗，不然缩小后「同事」那个气泡看不清。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const ASSETS = path.join(__dirname, '..', 'assets')
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const PWA = path.join(__dirname, '..', '..', 'frontend', 'public')
const PWA_SIZES = [192, 512]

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

/** 在隐藏的页面里把 SVG 画到 canvas 上，拿回 PNG */
async function render(win, size) {
  const svg = logoSvg(size)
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

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<html><body></body></html>')
  const images = []
  for (const size of ICO_SIZES) images.push({ size, png: await render(win, size) })
  fs.writeFileSync(path.join(ASSETS, 'icon.ico'), toIco(images))
  fs.writeFileSync(path.join(ASSETS, 'icon.png'), images.find((i) => i.size === 256).png)
  for (const size of PWA_SIZES) fs.writeFileSync(path.join(PWA, `icon-${size}.png`), await render(win, size))
  console.log(`icon.ico (${ICO_SIZES.join(', ')})、icon.png 和网页版的 icon-192.png、icon-512.png 已生成`)
  app.quit()
})
