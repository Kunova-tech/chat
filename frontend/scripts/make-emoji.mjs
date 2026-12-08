// 生成表情面板用的数据 src/chat/emojiData.ts：分类和顺序来自 Unicode 的 emoji-test.txt，
// 中英文名字和搜索关键词来自 CLDR 的 annotations。不是每次构建都跑，换 Unicode 版本时跑一次，把结果提交。
//
// 用法（先把 5 个文件下载到同一个文件夹）：
//   curl -o emoji-test.txt https://unicode.org/Public/emoji/15.0/emoji-test.txt
//   curl -o ann-en.xml https://raw.githubusercontent.com/unicode-org/cldr/release-44/common/annotations/en.xml
//   curl -o ann-zh.xml https://raw.githubusercontent.com/unicode-org/cldr/release-44/common/annotations/zh.xml
//   curl -o der-en.xml https://raw.githubusercontent.com/unicode-org/cldr/release-44/common/annotationsDerived/en.xml
//   curl -o der-zh.xml https://raw.githubusercontent.com/unicode-org/cldr/release-44/common/annotationsDerived/zh.xml
//   node scripts/make-emoji.mjs <那个文件夹>
//
// 用 15.0：Windows 11、近几年的 macOS / iOS / 安卓都画得出来；更新的表情在老系统上是方块。
// 肤色变体不放进来（和 Teams 默认一样只显示黄色的），Component 分组（单独的肤色、发型色块）也不要。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) {
  console.error('用法：node scripts/make-emoji.mjs <放数据文件的文件夹>')
  process.exit(1)
}
const read = (name) => readFileSync(join(dir, name), 'utf8')

const unescapeXml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** CLDR 的 annotations：cp → { name, keywords } （cp 里的 FE0F 已经去掉） */
function annotations(...files) {
  const map = new Map()
  for (const file of files) {
    const re = /<annotation cp="([^"]+)"( type="tts")?>([^<]*)<\/annotation>/g
    for (const [, cpRaw, tts, text] of read(file).matchAll(re)) {
      const cp = unescapeXml(cpRaw)
      const entry = map.get(cp) ?? { name: '', keywords: [] }
      if (tts) entry.name = unescapeXml(text).trim()
      else entry.keywords = unescapeXml(text).split('|').map((k) => k.trim()).filter(Boolean)
      map.set(cp, entry)
    }
  }
  return map
}

const en = annotations('ann-en.xml', 'der-en.xml')
const zh = annotations('ann-zh.xml', 'der-zh.xml')

/** Unicode 的分组 → 面板的分类。People & Body 里的手单独一类（和 Teams 一样） */
function category(group, subgroup) {
  switch (group) {
    case 'Smileys & Emotion':
      return 'smileys'
    case 'People & Body':
      return subgroup.startsWith('hand') ? 'hands' : 'people'
    case 'Animals & Nature':
      return 'animals'
    case 'Food & Drink':
      return 'food'
    case 'Travel & Places':
      return 'travel'
    case 'Activities':
      return 'activities'
    case 'Objects':
      return 'objects'
    case 'Symbols':
      return 'symbols'
    case 'Flags':
      return 'flags'
    default:
      return null
  }
}

const ORDER = ['smileys', 'hands', 'people', 'animals', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags']
const byCategory = new Map(ORDER.map((k) => [k, []]))
const SKIN = /[\u{1F3FB}-\u{1F3FF}]/u
// 一行里不能有分隔符（制表符、换行）和模板字符串的特殊字符
const clean = (s) => s.replace(/[\t\n`$\\]/g, ' ')

let group = ''
let subgroup = ''
let missing = 0
for (const line of read('emoji-test.txt').split('\n')) {
  const g = line.match(/^# group: (.+)$/)
  if (g) {
    group = g[1].trim()
    continue
  }
  const s = line.match(/^# subgroup: (.+)$/)
  if (s) {
    subgroup = s[1].trim()
    continue
  }
  const m = line.match(/^[0-9A-F ]+;\s*fully-qualified\s*#\s*(\S+)\s+E[\d.]+\s+(.+)$/)
  if (!m) continue
  const cat = category(group, subgroup)
  if (!cat) continue
  const emoji = m[1]
  if (SKIN.test(emoji)) continue
  const key = emoji.replace(/️/g, '')
  const a = en.get(key)
  const b = zh.get(key)
  if (!a?.name || !b?.name) missing++
  const enName = a?.name || m[2].trim()
  const zhName = b?.name || enName
  // 关键词去掉和名字重复的
  const enWords = (a?.keywords ?? []).filter((k) => k !== enName)
  const zhWords = (b?.keywords ?? []).filter((k) => k !== zhName)
  byCategory.get(cat).push([emoji, enName, zhName, enWords.join(' '), zhWords.join(' ')].map(clean).join('\t'))
}

const lines = []
let count = 0
for (const cat of ORDER) {
  lines.push(`@@${cat}`)
  lines.push(...byCategory.get(cat))
  count += byCategory.get(cat).length
}

const out = `// 由 scripts/make-emoji.mjs 生成（Unicode emoji 15.0 + CLDR 44），不要手改。
// 每类先一行「@@分类」，然后每个表情一行：表情\\t英文名\\t中文名\\t英文关键词\\t中文关键词
export const EMOJI_DATA = \`${lines.join('\n')}\`
`
writeFileSync(new URL('../src/chat/emojiData.ts', import.meta.url), out)
console.log(`${count} 个表情，${missing} 个没有 CLDR 名字（用了 Unicode 的英文名）`)
