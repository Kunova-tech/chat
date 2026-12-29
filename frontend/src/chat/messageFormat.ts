import type { TFunction } from 'i18next'
import type { Message } from '../api/types'
import { displayName, type MemberMap } from './names'

/** 提醒频道、小群里所有人的写法。从候选里选时中文界面写 @全部、英文写 @all（i18n 的 mentionAllName），手打哪个都算 */
export const MENTION_ALL = '@all'
const MENTION_ALL_ZH = ['@全部', '@所有人']

/** 以前按界面语言写成 @频道、@channel：旧消息里还有，照样标出来、编辑时照样算 */
export const OLD_MENTION_ALL_LABELS = ['@频道', '@channel']

// @全部、@所有人后面可以直接接字（@全部门 不算）；@all 要单独（大小写不分）：前后连着英文字母、数字的不算，比如 @Allen、me@all.com。不用后行断言，旧 iPhone 不认识
const ALL_WORD = /(^|[^a-z0-9_.+/-])@(?:all(?![a-z0-9_])|全部(?!门)|所有人)/i

/**
 * 正文是不是在 @ 所有人，不是返回 null。从候选里选的、自己手打的 @全部、@all 都算；
 * picked 是选过的「@名字」，先去掉，名字叫「All Star」的人不会变成 @ 所有人。old 是编辑旧消息时原来的写法
 */
export function mentionAllIn(body: string, picked: Iterable<string>, old: string | null): string | null {
  if (old !== null && OLD_MENTION_ALL_LABELS.includes(old) && body.includes(old)) return old
  let rest = body
  for (const label of picked) rest = rest.replaceAll(label, ' ')
  return ALL_WORD.test(rest) ? MENTION_ALL : null
}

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
  /** 大小写不分，后面连着英文字母、数字的不算（@all，不标 @Allen） */
  word?: boolean
}

/** 正文从 at 开始是不是这个 @ */
export function tokenAt(body: string, at: number, token: Token) {
  if (!token.word) return body.startsWith(token.text, at)
  const end = at + token.text.length
  return body.slice(at, end).toLowerCase() === token.text && !/[a-z0-9_]/i.test(body.charAt(end))
}

/**
 * 要标出来的 @：只有被 @ 的人自己看得到高亮（他的名字，或者 @全部、@all）。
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
  if (m.mentionsAll) {
    tokens.push({ text: MENTION_ALL, me: true, word: true })
    for (const text of [...MENTION_ALL_ZH, ...OLD_MENTION_ALL_LABELS]) tokens.push({ text, me: true })
  }
  return tokens
}
