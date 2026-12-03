import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import type { Member } from '../api/types'
import { mentionTokens } from './messageFormat'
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

  it('highlights @channel for everyone but the sender', () => {
    const tokens = mentionTokens({ senderId: 'li', mentionIds: [], mentionsAll: true }, members, 'me', t)
    expect(tokens.map((x) => x.text)).toEqual(['@频道', '@channel'])
  })
})
