import { describe, expect, it } from 'vitest'
import type { Conversation } from '../api/types'
import { isManuallyOrdered, sortChannels, sortRecent } from './listRules'

const c = (id: string, lastMessageAt: string | null, recentPosition: number | null = null) =>
  ({ id, lastMessageAt, recentPosition }) as Conversation

describe('sortRecent: the order of Recent', () => {
  const list = [c('old', '2026-12-01T00:00:00Z', 1), c('new', '2026-12-05T00:00:00Z', 2), c('fresh', '2026-12-03T00:00:00Z')]

  it('without manual ordering, newest message first', () => {
    expect(sortRecent(list, false).map((x) => x.id)).toEqual(['new', 'fresh', 'old'])
  })

  it('with manual ordering, by position; chats without a position go on top, newest first', () => {
    const more = [...list, c('fresher', '2026-12-04T00:00:00Z')]
    expect(sortRecent(more, true).map((x) => x.id)).toEqual(['fresher', 'fresh', 'old', 'new'])
  })

  it('does not change the list it was given', () => {
    const copy = [...list]
    sortRecent(list, true)
    expect(list).toEqual(copy)
  })
})

describe('sortChannels: the order of a team\'s channels', () => {
  const ch = (id: string, recentPosition: number | null = null, isDefault = false) =>
    ({ id, name: id, recentPosition, isDefault }) as Conversation
  const list = [ch('b', 1), ch('general', null, true), ch('a', 2), ch('c')]

  it('without manual ordering, the default channel first, then by name', () => {
    const plain = list.map((x) => ({ ...x, recentPosition: null }))
    expect(isManuallyOrdered(plain)).toBe(false)
    expect(sortChannels(plain, false).map((x) => x.id)).toEqual(['general', 'a', 'b', 'c'])
  })

  it('with manual ordering, by position; channels without one go on top in the default order', () => {
    expect(isManuallyOrdered(list)).toBe(true)
    expect(sortChannels(list, true).map((x) => x.id)).toEqual(['general', 'c', 'b', 'a'])
  })
})
