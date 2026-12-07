import { describe, expect, it } from 'vitest'
import { keepNewerMessages } from './conversations'
import type { Conversation } from './types'

const chat = (over: Partial<Conversation>): Conversation => ({
  id: 'c1',
  teamId: null,
  type: 'dm',
  name: null,
  topic: null,
  isPrivate: false,
  isDefault: false,
  lastSeq: 0,
  lastReadSeq: 0,
  unreadCount: 0,
  lastMessageAt: null,
  memberIds: ['me', 'ding'],
  mentionCount: 0,
  pinned: false,
  pinPosition: null,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
  ...over,
})

describe('keepNewerMessages', () => {
  it('拉到的列表比缓存旧时（新聊天还没有消息），最新消息用缓存里的', () => {
    const fetched = [chat({ lastSeq: 0, lastMessageAt: null, recentPosition: 2 })]
    const cached = [chat({ lastSeq: 1, lastMessageAt: '2026-12-08T01:00:00Z', unreadCount: 1 })]
    expect(keepNewerMessages(fetched, cached)[0]).toMatchObject({
      lastSeq: 1,
      lastMessageAt: '2026-12-08T01:00:00Z',
      unreadCount: 1,
      // 别的字段照服务器的
      recentPosition: 2,
    })
  })

  it('拉到的不比缓存旧时照服务器的；缓存里没有的照服务器的', () => {
    const fetched = [chat({ lastSeq: 2, lastMessageAt: '2026-12-08T02:00:00Z', unreadCount: 0 }), chat({ id: 'c2', lastSeq: 5 })]
    const cached = [chat({ lastSeq: 2, lastMessageAt: '2026-12-08T01:59:00Z', unreadCount: 3 })]
    expect(keepNewerMessages(fetched, cached)).toEqual(fetched)
    expect(keepNewerMessages(fetched, undefined)).toBe(fetched)
  })
})
