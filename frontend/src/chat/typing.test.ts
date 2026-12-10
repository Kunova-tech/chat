import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../api/types'

const post = vi.fn((..._args: unknown[]) => Promise.resolve())
vi.mock('../api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), post: (...a: unknown[]) => post(...a) }))

const { applyTyping, reportTyping, resetTypingReports, useTypingIn, useTypingStore } = await import('./typing')
const { handle } = await import('./realtime')

const typingEvent = (userId: string, typing: boolean) => ({
  type: 'typing' as const,
  conversationId: 'c1',
  seq: null,
  occurredAt: '2026-12-10T08:00:00Z',
  data: { userId, typing },
})

beforeEach(() => {
  post.mockClear()
  resetTypingReports()
  useTypingStore.setState({ byConversation: {} })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('reporting my own typing', () => {
  it('reports at most every 3 seconds while typing, and once when the box is emptied', () => {
    reportTyping('c1', 'h', 1000)
    reportTyping('c1', 'he', 2000)
    reportTyping('c1', 'hel', 3999)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenLastCalledWith('/api/conversations/c1/typing', { typing: true })

    reportTyping('c1', 'hell', 4000)
    expect(post).toHaveBeenCalledTimes(2)

    // 清空（或者发出去以后框空了）：报一次停了
    reportTyping('c1', '', 4500)
    expect(post).toHaveBeenCalledTimes(3)
    expect(post).toHaveBeenLastCalledWith('/api/conversations/c1/typing', { typing: false })
    // 本来就是空的：不再报
    reportTyping('c1', '  ', 4600)
    expect(post).toHaveBeenCalledTimes(3)
    // 再打字马上就报，不用等 3 秒
    reportTyping('c1', 'x', 4700)
    expect(post).toHaveBeenCalledTimes(4)
  })

  it('each conversation is counted on its own', () => {
    reportTyping('c1', 'a', 1000)
    reportTyping('c2', 'a', 1001)
    expect(post).toHaveBeenCalledTimes(2)
  })
})

describe('other people typing', () => {
  it('shows who is typing, not me, and hides them after a few quiet seconds', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'))
    const { result } = renderHook(() => useTypingIn('c1', 'me'))
    expect(result.current).toEqual([])

    act(() => {
      applyTyping('c1', 'u2', true)
      applyTyping('c1', 'me', true)
    })
    expect(result.current).toEqual(['u2'])

    act(() => {
      vi.advanceTimersByTime(4000)
      applyTyping('c1', 'u3', true)
    })
    expect(result.current).toEqual(['u2', 'u3'])

    // u2 六秒没再报：收起；u3 还在
    act(() => {
      vi.advanceTimersByTime(2100)
    })
    expect(result.current).toEqual(['u3'])
  })

  it('a typing event from the socket shows them; their message or a stop hides them', () => {
    const qc = new QueryClient()
    const { result } = renderHook(() => useTypingIn('c1', 'me'))
    act(() => handle(qc, 'me', typingEvent('u2', true)))
    expect(result.current).toEqual(['u2'])
    act(() => handle(qc, 'me', typingEvent('u2', false)))
    expect(result.current).toEqual([])

    act(() => handle(qc, 'me', typingEvent('u2', true)))
    const message = { id: 'm1', seq: 5, senderId: 'u2', body: 'hi' } as unknown as Message
    act(() =>
      handle(qc, 'me', { type: 'message.created', conversationId: 'c1', seq: 5, occurredAt: '2026-12-10T08:00:01Z', data: message }),
    )
    expect(result.current).toEqual([])
  })
})
