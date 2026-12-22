import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import type { Outgoing } from '../api/conversations'
import type { Message } from '../api/types'
import { useMessageStore } from './messageStore'
import { MAX_SERVER_ERRORS, retry, retryPending, send } from './sync'

// 实时连接一直在线、只有发消息的请求出错时：自己再试，而且同一个会话里先写的先到
const net = vi.hoisted(() => ({ fail: (_body: string): number | null => null, calls: [] as string[] }))

vi.mock('../api/conversations', async (original) => ({
  ...(await original<typeof import('../api/conversations')>()),
  sendMessage: vi.fn(async (conversationId: string, clientMsgId: string, message: Outgoing) => {
    net.calls.push(message.body)
    const status = net.fail(message.body)
    if (status !== null) throw new ApiError(status, 'unknown')
    return { id: clientMsgId, clientMsgId, conversationId, seq: net.calls.length, body: message.body } as unknown as Message
  }),
}))

const pending = (id = 'c1') => (useMessageStore.getState().pending[id] ?? []).map((p) => [p.body, p.status])

describe('sending when the request fails', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    net.calls.length = 0
    net.fail = () => null
  })
  afterEach(async () => {
    // 还在等重试的收掉，不留给下一个用例
    useMessageStore.getState().reset()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
  })

  it('retries by itself without a reconnect, and later messages wait their turn', async () => {
    let down = true
    net.fail = (body) => (down && body === 'A' ? 503 : null)
    send('c1', { body: 'A' })
    send('c1', { body: 'B' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(net.calls).toEqual(['A'])
    expect(pending()).toEqual([['A', 'sending'], ['B', 'sending']])

    down = false
    await vi.advanceTimersByTimeAsync(2000)
    expect(net.calls).toEqual(['A', 'A', 'B'])
    expect(pending()).toEqual([])
  })

  it('does not hold up other conversations', async () => {
    net.fail = (body) => (body === 'A' ? 503 : null)
    send('c1', { body: 'A' })
    send('c2', { body: 'B' })
    await vi.advanceTimersByTimeAsync(0)
    expect(pending('c2')).toEqual([])
  })

  it('tries again at once after reconnecting', async () => {
    net.fail = () => 0
    send('c1', { body: 'A' })
    await vi.advanceTimersByTimeAsync(20_000)
    const before = net.calls.length
    net.fail = () => null
    retryPending()
    await vi.advanceTimersByTimeAsync(0)
    expect(net.calls.length).toBe(before + 1)
    expect(pending()).toEqual([])
  })

  it('gives up after repeated server errors so the next message can go, and can be retried by hand', async () => {
    net.fail = (body) => (body === 'A' ? 500 : null)
    const id = send('c1', { body: 'A' })
    send('c1', { body: 'B' })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(net.calls.filter((b) => b === 'A')).toHaveLength(MAX_SERVER_ERRORS)
    expect(pending()).toEqual([['A', 'failed']])
    expect(net.calls.at(-1)).toBe('B')

    net.fail = () => null
    retry('c1', id)
    await vi.advanceTimersByTimeAsync(0)
    expect(pending()).toEqual([])
  })

  it('never gives up while the network is down', async () => {
    net.fail = () => 0
    send('c1', { body: 'A' })
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(pending()).toEqual([['A', 'sending']])
  })

  it('stops waiting when the push confirms the message first', async () => {
    net.fail = (body) => (body === 'A' ? 0 : null)
    const id = send('c1', { body: 'A' })
    send('c1', { body: 'B' })
    await vi.advanceTimersByTimeAsync(0)
    useMessageStore.getState().confirm('c1', [id])
    await vi.advanceTimersByTimeAsync(0)
    expect(net.calls).toEqual(['A', 'B'])
    expect(pending()).toEqual([])
  })
})
