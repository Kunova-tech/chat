import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, Message } from '../api/types'

// 请求在路上时又发生了别的事：换人登录、来了新消息。迟到的回答不能把它们盖掉
const api = vi.hoisted(() => ({ answer: (() => undefined) as (value?: unknown) => void }))
const held = vi.hoisted(() => () => new Promise((r) => (api.answer = r)))
vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  editMessage: vi.fn(held),
  recallMessage: vi.fn(held),
  addReaction: vi.fn(held),
  removeConversation: vi.fn(held),
}))

import { useMessageStore } from './messageStore'
import { handle } from './realtime'
import { bindQueryClient, edit, recall, removeChat, toggleReaction } from './sync'

const message = (seq: number) =>
  ({ id: `m${seq}`, seq, updatedSeq: seq, clientMsgId: `k${seq}`, conversationId: 'c1', senderId: 'u2', reactions: [] }) as unknown as Message
const store = () => useMessageStore.getState()
const seqs = () => store().byConversation.c1?.messages.map((m) => m.seq)

let client: QueryClient
beforeEach(() => {
  store().reset()
  client = new QueryClient()
  bindQueryClient(client)
  client.setQueryData(['chats'], [{ id: 'c1', teamId: null, type: 'dm', lastSeq: 1, lastReadSeq: 1, unreadCount: 0, mentionCount: 0 }])
  store().merge('c1', [message(1)], { loaded: true, syncSeq: 1 })
})
afterEach(() => bindQueryClient(null))

const listed = () => client.getQueryData<Conversation[]>(['chats'])!.map((c) => c.id)
function newMessage() {
  store().merge('c1', [message(2)], { syncSeq: 2 })
  client.setQueryData<Conversation[]>(['chats'], (list) => list!.map((c) => ({ ...c, lastSeq: 2, unreadCount: 1 })))
}

describe('answers after somebody else signed in', () => {
  it.each([
    ['edit', () => edit(message(1), { body: 'x' } as never)],
    ['recall', () => recall(message(1))],
    ['reaction', () => toggleReaction(message(1), '👍', 'u1')],
  ])('%s is dropped', async (_name, act) => {
    const acting = act()
    store().resetMessages()
    store().merge('c1', [message(3)], { loaded: true, syncSeq: 3 })
    api.answer(message(1))
    await acting
    expect(seqs()).toEqual([3])
  })
})

describe('deleting a chat', () => {
  it('takes it off the list', async () => {
    const removing = removeChat('c1')
    api.answer()
    await removing
    expect(listed()).toEqual([])
    expect(seqs()).toBeUndefined()
  })

  it('keeps it with only the new message when one came in meanwhile, also when the server announces the removal', async () => {
    const removing = removeChat('c1')
    newMessage()
    handle(client, 'u1', { type: 'conversation.removed', conversationId: 'c1', seq: null, occurredAt: '', data: { clearedSeq: 1 } })
    api.answer()
    await removing
    expect(listed()).toEqual(['c1'])
    expect(seqs()).toEqual([2])
  })

  it('being removed from it takes it away whatever came in', () => {
    newMessage()
    handle(client, 'u1', { type: 'conversation.removed', conversationId: 'c1', seq: null, occurredAt: '', data: {} })
    expect(listed()).toEqual([])
  })
})
