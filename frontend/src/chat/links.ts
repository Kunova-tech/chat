/**
 * 从消息正文里找网址，好让它能点开。规则和后端 Links.java（会话的「链接」分页）一样：
 * 只认 http:// 和 https:// 开头的；碰到空白、引号、尖括号和中文标点就算结束，
 * 末尾的英文标点（句号、逗号、右括号这些）不算网址的一部分，右括号成对时算（维基百科那种 …_(disambiguation)）。
 */

const URL_RE = /https?:\/\/[^\s<>"'`，。！？、；：（）「」『』《》【】]+/gi
const TRAILING = '.,;:!?)]}*_~'
const MAX_LENGTH = 2000

export type LinkPart = string | { url: string }

function count(s: string, c: string, end: number): number {
  let n = 0
  for (let i = 0; i < end; i++) if (s[i] === c) n++
  return n
}

/** 把一段文字切成普通文字和网址；没有网址时就是原文一段 */
export function splitLinks(text: string): LinkPart[] {
  const parts: LinkPart[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0]
    let end = url.length
    while (end > 0 && TRAILING.includes(url[end - 1])) {
      if (url[end - 1] === ')' && count(url, '(', end) >= count(url, ')', end)) break
      end--
    }
    url = url.slice(0, end)
    // 只有 https:// 没有主机名的不算
    if (url.length <= url.indexOf('://') + 3 || url.length > MAX_LENGTH) continue
    const start = m.index
    if (start > last) parts.push(text.slice(last, start))
    parts.push({ url })
    last = start + url.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts.length === 0 ? [text] : parts
}

/** 正文里的网址，按出现的先后，重复的只留一个 */
export function findLinks(text: string): string[] {
  const urls = splitLinks(text).flatMap((p) => (typeof p === 'string' ? [] : [p.url]))
  return [...new Set(urls)]
}

/** 卡片上显示的域名：去掉 www. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
