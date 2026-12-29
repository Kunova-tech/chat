// 生成截图里「表情」用的图 assets/snip-emoji.js：npm run snip-emoji -- <noto 文件夹>
// 和聊天里同一套图案（谷歌 Noto Emoji 3D，授权全文跟着放进 assets），聊天里的只有 64 像素，贴到截图上放大会糊，这里另做 128 像素的，只挑截图常用的。
// noto 文件夹怎么下载见 frontend/scripts/make-noto-emoji.mjs 开头。不是每次打包都跑，改了挑哪些表情才跑，把结果提交。
// 写成 js 里的 data: 地址，不是一张张图片文件：从文件读的图画到 canvas 上以后，canvas 就不让导出了。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const noto = process.argv.at(-1)
const assets = path.join(__dirname, '..', 'assets')
const EXTRA = '👀 💪 ✅ ❌ ❎ ⭕ ❗ ❓ ‼️ ⁉️ ⚠️ 🚫 ⛔ 💯 🔥 ⭐ ✨ 🎉 🎁 🏆 💡 📌 📍 🔔 🔍 🔒 ⏰ 📷 📞 💰 🌹 ☕ 🍻 ➡️ ⬅️ ⬆️ ⬇️ 🔴 🟢 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣'.split(' ')

app.whenReady().then(async () => {
  // 聊天的表情面板里「笑脸」「手势」两类，加上面挑的
  const lines = fs.readFileSync(path.join(__dirname, '../../frontend/src/chat/emojiData.ts'), 'utf8').split(/\r?\n/)
  const picked = []
  let group = ''
  for (const line of lines) {
    if (line.includes('@@')) group = line.split('@@')[1]
    else if (line.includes('\t') && (group === 'smileys' || group === 'hands')) picked.push(line.split('\t')[0])
  }
  const keys = [...new Set([...picked, ...EXTRA].map((e) => [...e].map((c) => c.codePointAt(0)).filter((c) => c !== 0xfe0f).map((c) => c.toString(16)).join('-')))]
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await win.loadURL('data:text/html,<body>')
  const out = []
  const missing = []
  for (const key of keys) {
    const file = path.join(noto, '3D/png/128', `emoji_u${key.split('-').map((h) => h.padStart(4, '0')).join('_')}.png`)
    if (!fs.existsSync(file)) {
      missing.push(key)
      continue
    }
    const url = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image()
      img.src = 'data:image/png;base64,${fs.readFileSync(file).toString('base64')}'
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = 128
      c.getContext('2d').drawImage(img, 0, 0, 128, 128)
      return c.toDataURL('image/webp', 0.85)
    })()`)
    out.push(`['${key}', '${url}'],`)
  }
  fs.writeFileSync(path.join(assets, 'snip-emoji.js'), [
    '// 由 scripts/make-snip-emoji.cjs 生成，不要手改。图案是谷歌 Noto Emoji 3D，授权见 snip-emoji-LICENSE.txt，缩成 WebP',
    'window.SNIP_EMOJI = [', ...out, ']', '',
  ].join('\n'))
  fs.writeFileSync(path.join(assets, 'snip-emoji-LICENSE.txt'), `Noto Emoji (3D) — https://github.com/googlefonts/noto-emoji\n\n${fs.readFileSync(path.join(noto, 'LICENSE'), 'utf8').trim()}\n`)
  console.log(`${out.length} 个，没有图的：${missing.join(' ') || '无'}`)
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
