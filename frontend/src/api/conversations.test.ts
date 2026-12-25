import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { keepNewerMessages, mergeRead, readsKey } from './conversations'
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

describe('mergeRead', () => {
  const read = (userId: string, lastReadSeq: number) => ({ userId, lastReadSeq })

  it('只往前走；没拉过的会话不写', () => {
    const client = new QueryClient()
    mergeRead(client, 'c1', 'u2', 5)
    expect(client.getQueryData(readsKey('c1'))).toBeUndefined()
    client.setQueryData(readsKey('c1'), [read('u2', 3), read('u3', 8)])
    mergeRead(client, 'c1', 'u2', 5)
    mergeRead(client, 'c1', 'u3', 6)
    expect(client.getQueryData(readsKey('c1'))).toEqual([read('u2', 5), read('u3', 8)])
    expect(client.getQueryState(readsKey('c1'))?.isInvalidated).toBe(false)
  })

  it('断过线、等下次打开重新拉的：收到一个人的位置，还是要重新拉', () => {
    const client = new QueryClient()
    client.setQueryData(readsKey('c1'), [read('u2', 3)])
    void client.invalidateQueries({ queryKey: ['reads'] })
    mergeRead(client, 'c1', 'u3', 5)
    expect(client.getQueryData(readsKey('c1'))).toEqual([read('u2', 3), read('u3', 5)])
    expect(client.getQueryState(readsKey('c1'))?.isInvalidated).toBe(true)
  })
})
