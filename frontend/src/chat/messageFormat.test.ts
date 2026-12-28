import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import type { Member } from '../api/types'
import { editedTime, mentionAllIn, mentionTokens, tokenAt } from './messageFormat'
import type { MemberMap } from './names'

const t = ((key: string) => key) as unknown as TFunction
const members: MemberMap = new Map([
  ['me', { displayName: '王芳' } as Member],
  ['li', { displayName: '李雷' } as Member],
])

describe('mentionTokens', () => {
  it('highlights only my own name for me', () => {
    const tokens = mentionTokens({ senderId: 'li', mentionIds: ['me', 'other'], mentionsAll: false }, members, 'me', t)
    expect(tokens).toEqual([{ text: '@王芳', me: true }])
  })

  it('shows plain text to the sender and to people who were not mentioned', () => {
    const m = { senderId: 'me', mentionIds: ['li'], mentionsAll: true }
    expect(mentionTokens(m, members, 'me', t)).toEqual([])
    expect(mentionTokens({ ...m, senderId: 'li', mentionsAll: false }, members, 'me', t)).toEqual([])
  })

  it('highlights @all (and the old wording) for everyone but the sender', () => {
    const tokens = mentionTokens({ senderId: 'li', mentionIds: [], mentionsAll: true }, members, 'me', t)
    expect(tokens.map((x) => x.text)).toEqual(['@all', '@全部', '@所有人', '@频道', '@channel'])
    const all = tokens[0]
    expect(tokenAt('hi @All 开会', 3, all)).toBe(true)
    expect(tokenAt('@all开会', 0, all)).toBe(true)
    expect(tokenAt('@Allen', 0, all)).toBe(false)
  })
})

describe('mentionAllIn', () => {
  it.each(['@all', '@All 开会', '大家好，@all 看一下', '@all开会', 'please read @ALL.', '@全部 开会', '大家好，@全部开会', '@所有人 开会'])('counts %s', (body) => {
    expect(mentionAllIn(body, [], null)).toBe('@all')
  })

  it.each(['all', '@Allen 看一下', '@allhands', 'me@all.com', 'https://x.example/@all', '全部', '@全部门'])('ignores %s', (body) => {
    expect(mentionAllIn(body, [], null)).toBeNull()
  })

  it('a colleague called All Star is not everyone', () => {
    expect(mentionAllIn('@All Star 看一下', ['@All Star'], null)).toBeNull()
    expect(mentionAllIn('@All Star @all', ['@All Star'], null)).toBe('@all')
  })

  it('editing an old message keeps its @频道 while the word is still there', () => {
    expect(mentionAllIn('@频道 改到四点', [], '@频道')).toBe('@频道')
    expect(mentionAllIn('改到四点', [], '@频道')).toBeNull()
    expect(mentionAllIn('@频道 随便写的', [], null)).toBeNull()
  })
})

describe('editedTime', () => {
  // 本地时间 2026-12-08 21:00
  const now = new Date(2026, 11, 8, 21, 0)
  const at = (...args: [number, number, number, number, number]) => new Date(...args).toISOString()

  it('today and yesterday say so', () => {
    expect(editedTime(at(2026, 11, 8, 20, 25), 'zh', now)).toBe('今天 20:25')
    expect(editedTime(at(2026, 11, 7, 20, 25), 'zh', now)).toBe('昨天 20:25')
    expect(editedTime(at(2026, 11, 8, 20, 25), 'en', now)).toMatch(/^today 0?8:25\sPM$/)
    expect(editedTime(at(2026, 11, 7, 20, 25), 'en', now)).toMatch(/^yesterday 0?8:25\sPM$/)
  })

  it('short (the line under the bubble): today is just the clock, the rest unchanged', () => {
    expect(editedTime(at(2026, 11, 8, 9, 18), 'zh', now, true)).toBe('09:18')
    expect(editedTime(at(2026, 11, 8, 9, 18), 'en', now, true)).toMatch(/^0?9:18\sAM$/)
    expect(editedTime(at(2026, 11, 7, 20, 25), 'zh', now, true)).toBe('昨天 20:25')
    expect(editedTime(at(2026, 0, 5, 9, 3), 'zh', now, true)).toBe('1月5日 09:03')
    expect(editedTime(at(2025, 11, 31, 23, 59), 'zh', now, true)).toBe('2025年12月31日 23:59')
  })

  it('earlier this year: month and day, no year', () => {
    expect(editedTime(at(2026, 0, 5, 9, 3), 'zh', now)).toBe('1月5日 09:03')
    expect(editedTime(at(2026, 0, 5, 9, 3), 'en', now)).toMatch(/^Jan 5 0?9:03\sAM$/)
  })

  it('an earlier year adds the year', () => {
    expect(editedTime(at(2025, 11, 31, 23, 59), 'zh', now)).toBe('2025年12月31日 23:59')
    expect(editedTime(at(2025, 11, 31, 23, 59), 'en', now)).toMatch(/^Dec 31, 2025 11:59\sPM$/)
  })
})
