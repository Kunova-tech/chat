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

export interface Token {
  text: string
  me: boolean
}

export function mentionTokens(m: Pick<Message, 'mentionIds' | 'mentionsAll'>, members: MemberMap, meId: string, t: TFunction): Token[] {
  const tokens: Token[] = m.mentionIds.map((id) => ({ text: `@${displayName(members, id, t)}`, me: id === meId }))
  if (m.mentionsAll) for (const text of MENTION_ALL_LABELS) tokens.push({ text, me: true })
  return tokens
}

