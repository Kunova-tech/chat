import { describe, expect, it } from 'vitest'
import type { Conversation } from '../api/types'
import { totalUnread } from './unread'

const c = (unreadCount: number, notifyLevel: Conversation['notifyLevel'] = 'all') => ({ unreadCount, notifyLevel }) as Conversation

describe('totalUnread', () => {
  it('adds up every team and skips muted conversations', () => {
    expect(totalUnread([[c(2), c(3, 'mentions'), c(9, 'none')], undefined, [c(1)]])).toBe(6)
  })

  it('is zero with nothing loaded', () => {
    expect(totalUnread([])).toBe(0)
  })
})
