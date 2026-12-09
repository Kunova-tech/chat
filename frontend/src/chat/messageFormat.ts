import type { TFunction } from 'i18next'
import type { Message } from '../api/types'
import { displayName, type MemberMap } from './names'

/** @频道 在两种界面语言里的写法；看消息的人不一定和发消息的人用同一种语言 */
export const MENTION_ALL_LABELS = ['@频道', '@channel']

export function time(iso: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

export function fullTime(iso: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso))
}

/**
 * 编辑时间，按本地时区：今天 →「今天 20:25」，昨天 →「昨天 20:25」，今年 →「12月8日 20:25」，更早带年份。
 * 英文同理：today / yesterday / Dec 8 / Dec 8, 2025。
 */
export function editedTime(iso: string, lang: string, now = new Date(), short = false) {
  const en = lang === 'en'
  const d = new Date(iso)
  const clock = time(iso, lang)
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  // short：气泡下面那行小字里，今天的只写钟点（「编辑于 09:18」）
  if (sameDay(d, now)) return short ? clock : `${en ? 'today' : '今天'} ${clock}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(d, yesterday)) return `${en ? 'yesterday' : '昨天'} ${clock}`
  const date = new Intl.DateTimeFormat(en ? 'en' : 'zh-CN', {
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    month: en ? 'short' : 'long',
    day: 'numeric',
  }).format(d)
  return `${date} ${clock}`
}

export interface Token {
  text: string
  me: boolean
}

/**
 * 要标出来的 @：只有被 @ 的人自己看得到高亮（他的名字，或者 @频道）。
 * 发消息的人和其他人看到的是普通文字。
 */
export function mentionTokens(
  m: Pick<Message, 'senderId' | 'mentionIds' | 'mentionsAll'>,
  members: MemberMap,
  meId: string,
  t: TFunction,
): Token[] {
  if (m.senderId === meId) return []
  const tokens: Token[] = []
  if (m.mentionIds.includes(meId)) tokens.push({ text: `@${displayName(members, meId, t)}`, me: true })
  if (m.mentionsAll) for (const text of MENTION_ALL_LABELS) tokens.push({ text, me: true })
  return tokens
}
