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

/** 头像上的字：中文取最后一个字（名），其他取前两个单词的首字母 */
export function initials(name: string) {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  if (/[㐀-鿿]/.test(trimmed)) return trimmed.slice(-1)
  const words = trimmed.split(/\s+/)
  return (words[0][0] + (words[1]?.[0] ?? '')).toUpperCase()
}

/** 团队头像：中文取第一个字，其他取前两个单词的首字母 */
export function teamInitials(name: string) {
  const trimmed = name.trim()
  if (/^[㐀-鿿]/.test(trimmed)) return trimmed[0]
  return initials(trimmed)
}

const HUES = [258, 222, 190, 160, 330, 290, 28, 205]

/** 同一个名字永远是同一个颜色 */
export function avatarHue(seed: string) {
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + ch.codePointAt(0)!) | 0
  return HUES[Math.abs(hash) % HUES.length]
}

/** 只允许跳回本站的路径，防止 ?next= 被用来跳到别的网站 */
export function safeNext(next: string | null | undefined, fallback = '/') {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback
  // 浏览器会吃掉地址里的制表符和换行，「/\t/host」会变成「//host」
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback
  return next
}
