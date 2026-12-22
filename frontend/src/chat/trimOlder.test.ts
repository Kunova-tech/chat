import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'
import { useMessageStore } from './messageStore'
import { KEEP_AFTER_LEAVING, catchUp, loadLatest, loadOlder, receive, trimOlder } from './sync'

// 服务器上有 1–400 号。离开会话后只留最新的，之后不管怎么来，从最早一条到最新一条中间都不能缺

const server = vi.hoisted(() => ({ hold: null as Promise<void> | null, changed: [] as number[] }))
const make = vi.hoisted(() => (seq: number, updatedSeq = seq) => ({ id: `m${seq}`, seq, updatedSeq, clientMsgId: `c${seq}`, conversationId: 'c1' }))

vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  fetchMessages: vi.fn(async (_: string, p: { before?: number; after?: number; limit: number }) => {
    if (p.after !== undefined) {
      const messages = server.changed.map((seq) => make(seq, 401))
      return { messages, hasMore: false, syncSeq: 400 + server.changed.length, hiddenIds: null, clearedSeq: null }
    }
    if (p.before !== undefined) await server.hold
    const end = (p.before ?? 401) - 1
    const start = Math.max(1, end - p.limit + 1)
    const messages = Array.from({ length: Math.max(0, end - start + 1) }, (_x, i) => make(start + i))
    return { messages, hasMore: start > 1, syncSeq: p.before === undefined ? 400 : null, hiddenIds: null, clearedSeq: null }
  }),
}))

const entry = () => useMessageStore.getState().byConversation.c1
const seqs = () => entry().messages.map((m) => m.seq)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('leaving a conversation scrolled far up', () => {
  beforeEach(async () => {
    useMessageStore.getState().reset()
    server.hold = null
    server.changed = []
    await loadLatest('c1')
    for (let i = 0; i < 7; i++) await loadOlder('c1')
  })

  it('keeps only the latest, and scrolling up gets the rest again', async () => {
    expect(seqs()).toEqual(range(1, 400))
    expect(entry().hasOlder).toBe(false)
    trimOlder('c1')
    expect(seqs()).toEqual(range(401 - KEEP_AFTER_LEAVING, 400))
    expect(entry()).toMatchObject({ hasOlder: true, syncSeq: 400, loaded: true })
    for (let i = 0; i < 7; i++) await loadOlder('c1')
    expect(seqs()).toEqual(range(1, 400))
    expect(entry().hasOlder).toBe(false)
  })

  it('drops an older page that was still on its way when leaving', async () => {
    useMessageStore.getState().keepLatest('c1', 300)
    let release = () => {}
    server.hold = new Promise((resolve) => { release = resolve })
    const beforeMerge = vi.fn()
    const pending = loadOlder('c1', beforeMerge)
    trimOlder('c1')
    release()
    await pending
    expect(beforeMerge).not.toHaveBeenCalled()
    expect(seqs()).toEqual(range(401 - KEEP_AFTER_LEAVING, 400))
  })

  it('does not let a change to a much older message open a hole', async () => {
    trimOlder('c1')
    receive(401, make(5, 401) as unknown as Message)
    expect(seqs()).toEqual(range(401 - KEEP_AFTER_LEAVING, 400))
    expect(entry().syncSeq).toBe(401)
    server.changed = [6, 390]
    await catchUp('c1')
    expect(seqs()).toEqual(range(401 - KEEP_AFTER_LEAVING, 400))
    expect(entry().messages.find((m) => m.seq === 390)?.updatedSeq).toBe(401)
  })

  it('takes a change that comes in while the page with that message is on its way', async () => {
    trimOlder('c1')
    let release = () => {}
    server.hold = new Promise((resolve) => { release = resolve })
    const pending = loadOlder('c1')
    receive(401, make(320, 401) as unknown as Message)
    receive(402, make(5, 402) as unknown as Message)
    release()
    await pending
    expect(seqs()).toEqual(range(301, 400))
    expect(entry().messages.find((m) => m.seq === 320)?.updatedSeq).toBe(401)
  })

  it('still takes a changed older message once everything is loaded', () => {
    receive(401, make(5, 401) as unknown as Message)
    expect(entry().messages.find((m) => m.seq === 5)?.updatedSeq).toBe(401)
  })
})
