import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'
import { useMessageStore } from './messageStore'
import { hideForMe, loadLatest, loadOlder } from './sync'

// 服务器上有 1–120 号；自己删掉的不给（和后端一样），给最新的在前面还有没有
const server = vi.hoisted(() => ({ hidden: new Set<string>(), recordHides: true, asked: [] as (number | undefined)[] }))

vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  hideMessages: vi.fn(async (ids: string[]) => {
    if (server.recordHides) for (const id of ids) server.hidden.add(id)
  }),
  fetchMessages: vi.fn(async (conversationId: string, p: { before?: number; after?: number; limit: number }) => {
    const all = Array.from({ length: 120 }, (_, i) => ({ id: `m${i + 1}`, seq: i + 1, updatedSeq: i + 1, clientMsgId: `c${i + 1}`, conversationId }))
      .filter((m) => !server.hidden.has(m.id))
    if (p.after !== undefined) return { messages: [], hasMore: false, syncSeq: 120, hiddenIds: null, clearedSeq: null }
    server.asked.push(p.before)
    const older = all.filter((m) => p.before === undefined || m.seq < p.before)
    const messages = older.slice(-p.limit) as unknown as Message[]
    return { messages, hasMore: older.length > messages.length, syncSeq: p.before === undefined ? 120 : null, hiddenIds: null, clearedSeq: null }
  }),
}))

const entry = () => useMessageStore.getState().byConversation.c1
const seqs = () => [entry().messages[0]?.seq, entry().messages.at(-1)?.seq]

describe('older messages after hiding everything loaded', () => {
  beforeEach(async () => {
    useMessageStore.getState().reset()
    server.hidden.clear()
    server.recordHides = true
    await loadLatest('c1')
    server.asked.length = 0
  })

  it('goes on with the ones before', async () => {
    expect(seqs()).toEqual([71, 120])
    await hideForMe(entry().messages)
    expect(entry().messages).toEqual([])
    await loadOlder('c1')
    expect(seqs()).toEqual([21, 70])
    await loadOlder('c1')
    expect(seqs()).toEqual([1, 70])
    expect(entry().hasOlder).toBe(false)
  })

  it('keeps going back when the server has not recorded the hiding yet', async () => {
    server.recordHides = false
    await hideForMe(entry().messages)
    await loadOlder('c1')
    expect(seqs()).toEqual([21, 70])
    expect(server.asked).toEqual([undefined, 71])
  })

  it('everything hidden: ends at the start instead of asking forever', async () => {
    for (let i = 1; i <= 120; i++) server.hidden.add(`m${i}`)
    await hideForMe(entry().messages)
    await loadOlder('c1')
    expect(entry()).toMatchObject({ messages: [], hasOlder: false })
    expect(server.asked).toHaveLength(1)
  })
})
