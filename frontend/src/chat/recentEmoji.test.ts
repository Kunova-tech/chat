import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRecentEmoji } from './recentEmoji'

const KEY = 'chat:recent-emoji'
const use = (emoji: string) => useRecentEmoji.getState().use(emoji)
const list = () => useRecentEmoji.getState().list

beforeEach(() => {
  localStorage.removeItem(KEY)
  useRecentEmoji.setState({ list: ['👍', '❤️'] })
})
afterEach(() => vi.restoreAllMocks())

describe('recently used emoji', () => {
  it('newest first, without repeats; what another window just used is kept', () => {
    use('🔥')
    use('👍')
    expect(list()).toEqual(['👍', '🔥', '❤️'])
    localStorage.setItem(KEY, JSON.stringify(['🚀', '👍', '🔥', '❤️']))
    use('🔥')
    expect(list()).toEqual(['🔥', '🚀', '👍', '❤️'])
  })

  it('no room left on this device: remembered while the page is open, not just the last one', () => {
    localStorage.setItem(KEY, JSON.stringify(['👍', '❤️']))
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    for (const e of ['🔥', '🚀', '💯']) use(e)
    expect(list()).toEqual(['💯', '🚀', '🔥', '👍', '❤️'])
    full.mockRestore()
    use('🎂')
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['🎂', '💯', '🚀', '🔥', '👍', '❤️'])
  })
})
