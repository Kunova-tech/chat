import type { ReactNode } from 'react'

const SNIPPET = 180

/** 正文太长时只取匹配处前后一段 */
export function snippet(body: string, q: string): string {
  if (body.length <= SNIPPET) return body
  const at = body.toLowerCase().indexOf(q.toLowerCase())
  const start = at < 0 ? 0 : Math.max(0, at - 60)
  const end = Math.min(body.length, start + SNIPPET)
  return `${start > 0 ? '…' : ''}${body.slice(start, end)}${end < body.length ? '…' : ''}`
}

/** 把匹配的部分包上 <mark>，不分大小写 */
export function highlight(text: string, q: string): ReactNode[] {
  const needle = q.toLowerCase()
  if (!needle) return [text]
  const parts: ReactNode[] = []
  const lower = text.toLowerCase()
  let from = 0
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
    if (at > from) parts.push(text.slice(from, at))
    parts.push(<mark key={at}>{text.slice(at, at + needle.length)}</mark>)
    from = at + needle.length
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}
