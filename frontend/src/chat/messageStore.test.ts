import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'
import { uuid } from '../lib/uuid'
import { repliesOf, rootsOf, syncStep, useMessageStore } from './messageStore'

const msg = (seq: number, clientMsgId = `c${seq}`, change: Partial<Message> = {}): Message => ({
  id: `m${seq}`,
  conversationId: 'conv',
  seq,
  updatedSeq: seq,
  senderId: 'u1',
  clientMsgId,
  body: `message ${seq}`,
  threadRootId: null,
  replyCount: 0,
  lastReplyAt: null,
  mentionIds: [],
  mentionsAll: false,
  reactions: [],
  editedAt: null,
  deletedAt: null,
  createdAt: new Date(2026, 11, 3, 10, seq).toISOString(),
  ...change,
})

const pending = (clientMsgId: string) => ({
  clientMsgId,
  conversationId: 'conv',
  body: clientMsgId,
  threadRootId: null,
  mentionIds: [],
  mentionsAll: false,
  createdAt: '',
  status: 'sending' as const,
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
    store.addPending(pending('mine'))
    store.addPending(pending('other'))
    store.merge('conv', [msg(1, 'mine')])
    expect(useMessageStore.getState().pending.conv.map((p) => p.clientMsgId)).toEqual(['other'])
  })

  it('keeps the newest version of a message whatever order the changes arrive in', () => {
    const { merge } = useMessageStore.getState()
    merge('conv', [msg(1)])
    merge('conv', [msg(1, 'c1', { updatedSeq: 4, body: '' , deletedAt: '2026-12-03T10:00:00Z' })]) // 撤回
    merge('conv', [msg(1, 'c1', { updatedSeq: 3, body: 'edited' })]) // 更早的编辑后到
    const [m] = useMessageStore.getState().byConversation.conv.messages
    expect(m.body).toBe('')
    expect(m.deletedAt).not.toBeNull()
  })

  it('only moves the sync position forward', () => {
    const store = useMessageStore.getState()
    store.merge('conv', [], { loaded: true, syncSeq: 5 })
    store.advance('conv', 6)
    store.advance('conv', 4)
    store.merge('conv', [], { syncSeq: 3 })
    expect(useMessageStore.getState().byConversation.conv.syncSeq).toBe(6)
  })

  it('separates the main list from thread replies', () => {
    const all = [msg(1), msg(2, 'c2', { threadRootId: 'm1' }), msg(3), msg(4, 'c4', { threadRootId: 'm1' })]
    expect(rootsOf(all).map((m) => m.seq)).toEqual([1, 3])
    expect(repliesOf(all, 'm1').map((m) => m.seq)).toEqual([2, 4])
  })

  it('decides what to do with a numbered event', () => {
    expect(syncStep(5, 6)).toBe('advance')
    expect(syncStep(6, 6)).toBe('applied') // 新回复和它的原消息共用一个号
    expect(syncStep(6, 3)).toBe('applied')
    expect(syncStep(5, 8)).toBe('gap')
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
