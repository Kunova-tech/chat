import { beforeEach, describe, expect, it } from 'vitest'
import { quickEmojiFor, reloadQuickEmoji, rememberReaction } from './quickEmoji'

const row = (reactions: { emoji: string; userIds: string[] }[] = []) => quickEmojiFor({ reactions }, 'u1')

describe('quick emoji row', () => {
  beforeEach(() => {
    localStorage.clear()
    reloadQuickEmoji()
  })

  it('starts with the six common ones', () => {
    expect(row()).toEqual(['👍', '❤️', '😆', '😮', '😢', '😡'])
  })

  it('an emoji found in the library stays in the row for every message, also after reopening', () => {
    rememberReaction('👌')
    expect(row()).toEqual(['👍', '❤️', '😆', '😮', '😢', '👌'])
    reloadQuickEmoji()
    expect(row()).toEqual(['👍', '❤️', '😆', '😮', '😢', '👌'])
  })

  it('a new one takes the place of the least recently used; the others do not move', () => {
    for (const e of ['👌', '🔥', '🚀']) rememberReaction(e)
    expect(row()).toEqual(['👍', '❤️', '😆', '🚀', '🔥', '👌'])
    rememberReaction('👌')
    rememberReaction('👍')
    expect(row()).toEqual(['👍', '❤️', '😆', '🚀', '🔥', '👌'])
    rememberReaction('💯')
    expect(row()).toEqual(['👍', '❤️', '😆', '🚀', '💯', '👌'])
  })

  it('my own reaction on a message is always in the row', () => {
    expect(row([{ emoji: '🎂', userIds: ['u1'] }]).at(-1)).toBe('🎂')
    expect(row([{ emoji: '🎂', userIds: ['u2'] }])).not.toContain('🎂')
  })

  it('broken saved data falls back to the common ones', () => {
    localStorage.setItem('chat:quick-emoji', '{"slots":["👍",3],"used":[]}')
    reloadQuickEmoji()
    expect(row()).toEqual(['👍', '❤️', '😆', '😮', '😢', '😡'])
  })
})
