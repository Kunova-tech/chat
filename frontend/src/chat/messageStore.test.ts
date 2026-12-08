import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'
import { uuid } from '../lib/uuid'
import { syncStep, useMessageStore } from './messageStore'

const msg = (seq: number, clientMsgId = `c${seq}`, change: Partial<Message> = {}): Message => ({
  id: `m${seq}`,
  conversationId: 'conv',
  seq,
  updatedSeq: seq,
  senderId: 'u1',
  clientMsgId,
  body: `message ${seq}`,
  replyToId: null,
  replyTo: null,
  mentionIds: [],
  mentionsAll: false,
  reactions: [],
  attachments: [],
  editedAt: null,
  deletedAt: null,
  createdAt: new Date(2026, 11, 3, 10, seq).toISOString(),
  ...change,
})

const pending = (clientMsgId: string) => ({
  clientMsgId,
  conversationId: 'conv',
  body: clientMsgId,
  replyToId: null,
  mentionIds: [],
  mentionsAll: false,
  attachments: [],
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

  it('delete for me: a hidden message is gone and stays gone when a newer version is pushed', () => {
    const store = useMessageStore.getState()
    store.merge('conv', [msg(1), msg(2)], { loaded: true, syncSeq: 2 })
    store.hide('conv', ['m1'])
    expect(seqs()).toEqual([2])
    // 别人给它点了表情：推来的新版本也不收
    store.merge('conv', [msg(1, 'c1', { updatedSeq: 3, reactions: [{ emoji: '👍', userIds: ['u2'] }] })])
    expect(seqs()).toEqual([2])
  })

  it('clear history: everything up to the cleared seq is gone, newer messages still come in', () => {
    const store = useMessageStore.getState()
    store.merge('conv', [msg(1), msg(2), msg(3)], { loaded: true, hasOlder: true, syncSeq: 3 })
    store.clearUpTo('conv', 3)
    expect(seqs()).toEqual([])
    expect(useMessageStore.getState().byConversation.conv.hasOlder).toBe(false)
    store.merge('conv', [msg(2, 'c2', { updatedSeq: 4 }), msg(5)])
    expect(seqs()).toEqual([5])
    // 只往前走
    store.clearUpTo('conv', 1)
    expect(useMessageStore.getState().byConversation.conv.clearedSeq).toBe(3)
  })

  it('the first page brings the cleared position with it', () => {
    useMessageStore.getState().merge('conv', [msg(1), msg(4)], { loaded: true, syncSeq: 4, clearedSeq: 2 })
    expect(seqs()).toEqual([4])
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
