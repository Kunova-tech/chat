// 生成聊天室里显示的表情图片 public/emoji/<编号>.webp 和清单 src/chat/emojiImages.ts。
// 所有设备看到的表情一样（不用各家系统的表情字体）：图案是微软的 Fluent Emoji（Color 风格），国旗用 flag-icons，都是 MIT 许可。
// 只做表情面板里有的那些（src/chat/emojiData.ts）；两边都没有的（情侣、家庭）不出图，页面上照旧用文字。
// 不是每次构建都跑，换表情版本时跑一次，把结果提交。
//
// 用法（先把两个来源下载到临时文件夹，不用整个仓库）：
//   git clone --filter=blob:none --no-checkout --depth 1 https://github.com/microsoft/fluentui-emoji fluent
//   cd fluent; git sparse-checkout set --no-cone '/assets/**/metadata.json' '/assets/**/Color/*.svg' '/LICENSE'; git checkout
//   （Git Bash 里先 export MSYS_NO_PATHCONV=1，不然 /LICENSE 会被改写成 Git 的安装目录）
//   npm pack flag-icons，解开得到 package 文件夹
//   node scripts/make-fluent-emoji.mjs <fluent 文件夹> <flag-icons 的 package 文件夹>
//
// 用 Playwright 打开 Edge 把 SVG 画成 64×64 的 WebP（页面上显示 20–32px，高分屏也清楚）。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const [fluentDir, flagDir] = process.argv.slice(2)
if (!fluentDir || !flagDir) {
  console.error('用法：node scripts/make-fluent-emoji.mjs <fluent 文件夹> <flag-icons 的 package 文件夹>')
  process.exit(1)
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public/emoji')
const SIZE = 64

/** 和 src/chat/emojiImage.ts 的 emojiKey 一样：码位的十六进制用 - 连起来，去掉 FE0F */
const keyOf = (emoji) => [...emoji].map((c) => c.codePointAt(0)).filter((cp) => cp !== 0xfe0f).map((cp) => cp.toString(16)).join('-')

// 面板里的全套表情（emojiData.ts 每行第一个字段）
const data = readFileSync(join(root, 'src/chat/emojiData.ts'), 'utf8')
const wanted = data.split('\n').filter((l) => l.includes('\t')).map((l) => l.split('\t')[0].replace(/^.*`/, ''))

// Fluent：表情 → SVG（有肤色的用 Default 那个）
const fluent = new Map()
for (const name of readdirSync(join(fluentDir, 'assets'))) {
  const base = join(fluentDir, 'assets', name)
  if (!existsSync(join(base, 'metadata.json'))) continue
  const meta = JSON.parse(readFileSync(join(base, 'metadata.json'), 'utf8'))
  const colorDir = [join(base, 'Color'), join(base, 'Default', 'Color')].find((d) => existsSync(d))
  const svg = colorDir && readdirSync(colorDir).find((f) => f.endsWith('.svg'))
  if (svg) fluent.set(keyOf(meta.glyph), join(colorDir, svg))
}

// flag-icons 里文件名和地区代码不一样的几个：阿森松岛、特里斯坦-达库尼亚归在圣赫勒拿下面；休达和梅利利亚用西班牙国旗（各家表情都这样画）
const FLAG_ALIAS = { ac: 'sh-ac', ta: 'sh-ta', ea: 'es' }

// 国旗：两个区域指示符 → 国家代码；英格兰、苏格兰、威尔士是标签序列
const flagFile = (emoji) => {
  const cps = [...emoji].map((c) => c.codePointAt(0))
  if (cps.length === 2 && cps.every((cp) => cp >= 0x1f1e6 && cp <= 0x1f1ff)) {
    const code = cps.map((cp) => String.fromCharCode(cp - 0x1f1e6 + 97)).join('')
    return join(flagDir, 'flags/4x3', `${FLAG_ALIAS[code] ?? code}.svg`)
  }
  if (cps[0] === 0x1f3f4 && cps.length > 2) {
    const tag = cps.slice(1, -1).map((cp) => String.fromCharCode(cp - 0xe0000)).join('') // gbeng
    return join(flagDir, 'flags/4x3', `${tag.slice(0, 2)}-${tag.slice(2)}.svg`)
  }
  return null
}

const jobs = []
const missing = []
for (const emoji of wanted) {
  const key = keyOf(emoji)
  const fromFluent = fluent.get(key)
  const flag = fromFluent ? null : flagFile(emoji)
  if (fromFluent) jobs.push({ key, svg: readFileSync(fromFluent, 'utf8'), flag: false })
  else if (flag && existsSync(flag)) jobs.push({ key, svg: readFileSync(flag, 'utf8'), flag: true })
  else missing.push(emoji)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
const page = await browser.newPage()
for (let i = 0; i < jobs.length; i += 50) {
  const batch = jobs.slice(i, i + 50)
  const images = await page.evaluate(async ({ batch, size }) => {
    const draw = async ({ svg, flag }) => {
      const img = new Image()
      img.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`
      await img.decode()
      const canvas = new OffscreenCanvas(size, size)
      const g = canvas.getContext('2d')
      if (flag) {
        // 国旗 4:3，放在正方形中间，圆角，像一面小旗子
        const w = size, h = size * 0.75, y = (size - h) / 2
        g.save()
        g.beginPath()
        g.roundRect(0, y, w, h, size * 0.1)
        g.clip()
        g.drawImage(img, 0, y, w, h)
        g.restore()
      } else {
        g.drawImage(img, 0, 0, size, size)
      }
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let s = ''
      for (const b of bytes) s += String.fromCharCode(b)
      return btoa(s)
    }
    return Promise.all(batch.map(draw))
  }, { batch, size: SIZE })
  batch.forEach((job, k) => writeFileSync(join(out, `${job.key}.webp`), Buffer.from(images[k], 'base64')))
}
await browser.close()

// 许可说明（两个来源都是 MIT）
writeFileSync(join(out, 'LICENSE.txt'), [
  '这个文件夹里的表情图片由 scripts/make-fluent-emoji.mjs 生成。',
  'Emoji images in this folder are generated by scripts/make-fluent-emoji.mjs from:',
  '',
  '1. Fluent Emoji (Color) — https://github.com/microsoft/fluentui-emoji',
  readFileSync(join(fluentDir, 'LICENSE'), 'utf8').trim(),
  '',
  '2. Country flags: flag-icons — https://github.com/lipis/flag-icons',
  readFileSync(join(flagDir, 'LICENSE'), 'utf8').trim(),
  '',
].join('\n'))

// 清单：页面靠它知道哪些表情有图（没有的照旧用文字，不去请求不存在的图片）
writeFileSync(join(root, 'src/chat/emojiImages.ts'), [
  '// 由 scripts/make-fluent-emoji.mjs 生成，不要手改：public/emoji/ 里有图片的表情（emojiKey 的结果，空格分开）',
  `export const EMOJI_IMAGE_KEYS = '${jobs.map((j) => j.key).join(' ')}'`,
  '',
].join('\n'))

console.log(`出了 ${jobs.length} 张图（其中国旗 ${jobs.filter((j) => j.flag).length} 面），没有图的 ${missing.length} 个：${missing.join(' ')}`)
