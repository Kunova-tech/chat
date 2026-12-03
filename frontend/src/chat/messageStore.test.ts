import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'
import { uuid } from '../lib/uuid'
import { firstGap, useMessageStore } from './messageStore'

const msg = (seq: number, clientMsgId = `c${seq}`): Message => ({
  id: `m${seq}`,
  conversationId: 'conv',
  seq,
  senderId: 'u1',
  clientMsgId,
  body: `message ${seq}`,
  threadRootId: null,
  editedAt: null,
  deletedAt: null,
  createdAt: new Date(2026, 11, 3, 10, seq).toISOString(),
})

const seqs = () => useMessageStore.getState().byConversation.conv.messages.map((m) => m.seq)

describe('message store', () => {
  beforeEach(() => useMessageStore.getState().reset())

  it('keeps messages ordered and unique however they arrive', () => {
    const { merge } = useMessageStore.getState()
    merge('conv', [msg(3), msg(1)])
    merge('conv', [msg(2), msg(3)]) // 推送和补拉拿到同一条
    merge('conv', [msg(5)])
    merge('conv', [msg(4), msg(5), msg(1)])
    expect(seqs()).toEqual([1, 2, 3, 4, 5])
  })

  it('replaces the pending copy once the server confirms it', () => {
    const store = useMessageStore.getState()
    store.addPending({ clientMsgId: 'mine', conversationId: 'conv', body: 'hi', createdAt: '', status: 'sending' })
    store.addPending({ clientMsgId: 'other', conversationId: 'conv', body: 'yo', createdAt: '', status: 'sending' })
    store.merge('conv', [msg(1, 'mine')])
    expect(useMessageStore.getState().pending.conv.map((p) => p.clientMsgId)).toEqual(['other'])
  })

  it('finds where a gap starts', () => {
    expect(firstGap([msg(4), msg(5), msg(6)])).toBeNull()
    expect(firstGap([msg(4), msg(5), msg(8), msg(9)])).toBe(5)
    expect(firstGap([])).toBeNull()
  })
})

describe('uuid', () => {
  it('works without crypto.randomUUID (plain http on a LAN address)', () => {
    vi.stubGlobal('isSecureContext', false)
    const ids = new Set(Array.from({ length: 50 }, uuid))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    vi.unstubAllGlobals()
  })
})
