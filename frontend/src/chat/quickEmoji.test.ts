import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { quickEmojiFor, reloadQuickEmoji, rememberReaction, useQuickRow } from './quickEmoji'
import { useRecentEmoji } from './recentEmoji'

const KEY = 'chat:quick-emoji'
const COMMON = ['👍', '❤️', '😆', '😮', '😢', '😡']
const row = (reactions: { emoji: string; userIds: string[] }[] = []) => quickEmojiFor({ reactions }, 'u1')

describe('quick emoji row', () => {
  beforeEach(() => {
    localStorage.clear()
    reloadQuickEmoji()
    useRecentEmoji.setState({ list: [] })
  })

  it('starts with the six common ones', () => {
    expect(row()).toEqual(COMMON)
  })

  it('the one I just used comes first on every message, also after reopening', () => {
    rememberReaction('👌')
    expect(row()).toEqual(['👌', '👍', '❤️', '😆', '😮', '😢'])
    reloadQuickEmoji()
    expect(row()).toEqual(['👌', '👍', '❤️', '😆', '😮', '😢'])
    // 表情面板的「最近用过」也记着
    expect(useRecentEmoji.getState().list[0]).toBe('👌')
  })

  it('newest first; the ones already on the left stay where they are when used again', () => {
    for (const e of ['👌', '🔥', '🚀']) rememberReaction(e)
    expect(row()).toEqual(['🚀', '🔥', '👌', '👍', '❤️', '😆'])
    rememberReaction('👌')
    rememberReaction('🚀')
    expect(row()).toEqual(['🚀', '🔥', '👌', '👍', '❤️', '😆'])
  })

  it('a common one from the right also moves to the front', () => {
    rememberReaction('😢')
    expect(row()).toEqual(['😢', '👍', '❤️', '😆', '😮', '😡'])
  })

  it('👍 ❤️ 😆 never fall out, however many others I use', () => {
    for (const e of ['👌', '🔥', '🚀', '💯', '🎂']) rememberReaction(e)
    expect(row()).toEqual(['🎂', '💯', '🚀', '👍', '❤️', '😆'])
    rememberReaction('😆')
    expect(row()).toEqual(['😆', '🎂', '💯', '🚀', '👍', '❤️'])
    rememberReaction('🥳')
    expect(row()).toEqual(['🥳', '😆', '🎂', '💯', '👍', '❤️'])
  })

  it('my own reaction on a message is always in the row', () => {
    expect(row([{ emoji: '🎂', userIds: ['u1'] }])).toEqual(['👍', '❤️', '😆', '😮', '😢', '🎂'])
    expect(row([{ emoji: '🎂', userIds: ['u2'] }])).not.toContain('🎂')
    for (const e of ['👌', '🔥', '🚀']) rememberReaction(e)
    expect(row([{ emoji: '🎂', userIds: ['u1'] }])).toEqual(['🚀', '🔥', '🎂', '👍', '❤️', '😆'])
  })

  it('what was saved before the order changed: the ones I had used move to the front, newest first', () => {
    localStorage.setItem(KEY, JSON.stringify({ slots: ['🔥', '👌', '😡'], used: ['👌', '🔥', '😡'] }))
    reloadQuickEmoji()
    expect(row()).toEqual(['👌', '🔥', '👍', '❤️', '😆', '😡'])
    // 😢 排在自己选的 👌 前面：是刚放过的，不能搬没了
    localStorage.setItem(KEY, JSON.stringify({ slots: ['👌', '😢', '🎂'], used: ['😢', '👌', '🎂'] }))
    reloadQuickEmoji()
    expect(row()).toEqual(['😢', '👌', '🎂', '👍', '❤️', '😆'])
    localStorage.setItem(KEY, JSON.stringify({ slots: ['😮', '😢', '😡'], used: ['😡', '😢', '😮'] }))
    reloadQuickEmoji()
    expect(row()).toEqual(COMMON)
  })

  it.each(['{"slots":["👍",3],"used":[]}', '{"slots":[],"used":["🔥","🔥","👌"]}', '{"slots":[],"used":["👌","🔥","🚀","🎂"]}', '{"row":["👍","👍","❤️","😆","😮","😢"]}', '{"row":["🔥"]}', '{"row":7}', 'null', '{'])(
    'broken saved data (%s) falls back to the common ones',
    (saved) => {
      localStorage.setItem(KEY, saved)
      reloadQuickEmoji()
      expect(row()).toEqual(COMMON)
    },
  )

  it('two windows: what the other one just used is kept', () => {
    rememberReaction('👌')
    // 另一个窗口接着放了 🔥：这边还没收到通知就又放一个，也不能把它冲掉
    localStorage.setItem(KEY, JSON.stringify({ row: ['🔥', '👌', '👍', '❤️', '😆', '😮'] }))
    rememberReaction('🚀')
    expect(row()).toEqual(['🚀', '🔥', '👌', '👍', '❤️', '😆'])
    localStorage.setItem(KEY, JSON.stringify({ row: ['💯', '🚀', '🔥', '👍', '❤️', '😆'] }))
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
    expect(row()[0]).toBe('💯')
  })

  it('does not reorder while it is open, only the next time it opens', () => {
    const { result, rerender } = renderHook(({ open }) => useQuickRow(open, undefined, 'u1'), { initialProps: { open: true } })
    act(() => rememberReaction('👌'))
    rerender({ open: true })
    expect(result.current).toEqual(COMMON)
    rerender({ open: false })
    rerender({ open: true })
    expect(result.current[0]).toBe('👌')
  })

  // 去掉以后那一格马上换成别的：手快再点一下就放错了
  it('my own reaction takes a place and keeps it after I take it off, until the row is opened again', () => {
    const mine = (emoji?: string) => ({ reactions: emoji ? [{ emoji, userIds: ['u1'] }] : [] })
    const { result, rerender } = renderHook(({ open, message }) => useQuickRow(open, message, 'u1', 3), {
      initialProps: { open: true, message: mine('🎂') },
    })
    expect(result.current).toEqual(['👍', '❤️', '🎂'])
    rerender({ open: true, message: mine() })
    expect(result.current).toEqual(['👍', '❤️', '🎂'])
    // 从「＋」里换成了别的：看得到自己放的是哪个
    rerender({ open: true, message: mine('🚀') })
    expect(result.current).toEqual(['👍', '❤️', '🚀'])
    rerender({ open: false, message: mine() })
    rerender({ open: true, message: mine() })
    expect(result.current).toEqual(COMMON.slice(0, 3))
  })
})
