// 日期和名字的显示

export function formatDate(iso: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { dateStyle: 'medium' }).format(new Date(iso))
}

export function formatDateTime(iso: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

// 列表里每一行都要格式化一次时间：新建 Intl.DateTimeFormat 很慢（拖动排序时一帧要几十个），建一次重复用
const clocks = new Map<string, Intl.DateTimeFormat>()
const listClock = (locale: string) => {
  let f = clocks.get(locale)
  if (!f) clocks.set(locale, (f = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })))
  return f
}
let monthDay: Intl.DateTimeFormat | undefined
const listMonthDay = () => (monthDay ??= new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }))

/**
 * 聊天列表右边的时间：今天显示时刻（HH:mm），昨天显示「昨天」，今年显示月日，更早显示年月日。
 * yesterday 是已经翻译好的「昨天」；now 只给测试用
 */
export function formatListTime(iso: string, lang: string, yesterday: string, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const en = lang === 'en'
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diffDays = Math.round((day(now) - day(d)) / 86_400_000)
  if (diffDays === 0) {
    return listClock(en ? 'en' : 'zh-CN').format(d)
  }
  if (diffDays === 1) return yesterday
  if (d.getFullYear() === now.getFullYear()) {
    return en
      ? listMonthDay().format(d)
      : `${d.getMonth() + 1}月${d.getDate()}日`
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

/**
 * 头像上的字：有汉字取最后一个字（名）；其他按空格分词，取第一个和最后一个单词的首字母
 * （HONG MING SOON → HS，和 Teams 一样，连字符不拆），只有一个单词就取它的首字母
 */
export function initials(name: string) {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  if (/[㐀-鿿]/.test(trimmed)) return trimmed.slice(-1)
  const words = trimmed.split(/\s+/)
  const last = words.length > 1 ? words.at(-1)![0] : ''
  return (words[0][0] + last).toUpperCase()
}

/** 团队头像：中文开头取第一个字，其他和人名一样取第一个和最后一个单词的首字母 */
export function teamInitials(name: string) {
  const trimmed = name.trim()
  if (/^[㐀-鿿]/.test(trimmed)) return trimmed[0]
  return initials(trimmed)
}

const HUES = [258, 222, 190, 160, 330, 290, 28, 205]

/** 同一个名字永远是同一个颜色 */
export function avatarHue(seed: string) {
  return HUES[hueIndex(seed)]
}

function hueIndex(seed: string) {
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + ch.codePointAt(0)!) | 0
  return Math.abs(hash) % HUES.length
}

/**
 * 排在一起的几个（一个团队的频道）尽量不撞色：先用自己的颜色，被占了就用下一个没人用的，八种都用完了再重复。
 * 按 id 排好再分，和显示的顺序无关，拖动排序、改名都不会变色
 */
export function distinctHues(ids: Iterable<string>) {
  const hues = new Map<string, number>()
  let free = new Set(HUES)
  for (const id of [...new Set(ids)].sort()) {
    if (free.size === 0) free = new Set(HUES)
    let i = hueIndex(id)
    while (!free.has(HUES[i])) i = (i + 1) % HUES.length
    free.delete(HUES[i])
    hues.set(id, HUES[i])
  }
  return hues
}

/** 只允许跳回本站的路径，防止 ?next= 被用来跳到别的网站 */
export function safeNext(next: string | null | undefined, fallback = '/') {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback
  // 浏览器会吃掉地址里的制表符和换行，「/\t/host」会变成「//host」
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback
  return next
}
