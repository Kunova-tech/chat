import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatsKey } from '../api/conversations'
import type { Conversation } from '../api/types'
import { byPinPosition, useMovePinned, useUnpin } from './pinnedOrder'

const conv = (id: string, pinPosition: number | null): Conversation => ({
  id,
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
  memberIds: ['u1', 'u2'],
  mentionCount: 0,
  pinned: pinPosition !== null,
  pinPosition,
  recentPosition: null,
  notifyLevel: 'all',
  postPolicy: 'everyone',
})

const initial = () => [conv('a', 1), conv('b', 2), conv('c', 3), conv('d', null)]

const pinnedIds = (client: QueryClient) =>
  (client.getQueryData<Conversation[]>(chatsKey) ?? [])
    .filter((c) => c.pinned)
    .sort(byPinPosition)
    .map((c) => c.id)

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client }, children)

let requests: { url: string; method: string; body: unknown }[]
let respond: (url: string, body: { pinned: boolean; afterId?: string | null }) => Response

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(chatsKey, initial())
  document.cookie = 'XSRF-TOKEN=t'
  requests = []
  respond = () => new Response('{}', { status: 500 })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      requests.push({ url, method: init?.method ?? 'GET', body })
      return respond(url, body)
    }),
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('byPinPosition', () => {
  it('sorts ascending with null last', () => {
    const list = [conv('n', null), conv('c', 3), conv('a', 1), conv('b', 2)]
    expect(list.sort(byPinPosition).map((c) => c.id)).toEqual(['a', 'b', 'c', 'n'])
  })
})

describe('useMovePinned', () => {
  it('moves right away and sends pinned + afterId, then keeps the server answer', async () => {
    respond = (_url, body) =>
      new Response(JSON.stringify({ ...conv('c', 1.5), pinned: body.pinned }), { status: 200 })
    const { result } = renderHook(() => useMovePinned(null), { wrapper })
    act(() => result.current('c', 'a'))
    expect(pinnedIds(client)).toEqual(['a', 'c', 'b'])
    await waitFor(() => expect(requests.some((r) => r.url === '/api/conversations/c/pin')).toBe(true))
    const put = requests.find((r) => r.url === '/api/conversations/c/pin')!
    expect(put.method).toBe('PUT')
    expect(put.body).toEqual({ pinned: true, afterId: 'a' })
    const positionOfC = () => client.getQueryData<Conversation[]>(chatsKey)!.find((c) => c.id === 'c')!.pinPosition
    await waitFor(() => expect(positionOfC()).toBe(1.5))
    expect(pinnedIds(client)).toEqual(['a', 'c', 'b'])
  })

  it('afterId null moves to the top', () => {
    const { result } = renderHook(() => useMovePinned(null), { wrapper })
    act(() => result.current('c', null))
    expect(pinnedIds(client)).toEqual(['c', 'a', 'b'])
  })

  it('restores the cache and calls onError when the request fails', async () => {
    const onError = vi.fn()
    const refetch = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useMovePinned(null, onError), { wrapper })
    act(() => result.current('c', null))
    expect(pinnedIds(client)).toEqual(['c', 'a', 'b'])
    await waitFor(() => expect(onError).toHaveBeenCalled())
    expect(client.getQueryData(chatsKey)).toEqual(initial())
    // 退回去之后要重新拉一次，免得盖掉这期间到的新数据
    expect(refetch).toHaveBeenCalledWith({ queryKey: chatsKey })
  })
})

describe('useUnpin', () => {
  it('unpins right away and sends pinned false', async () => {
    respond = () => new Response(JSON.stringify(conv('b', null)), { status: 200 })
    const { result } = renderHook(() => useUnpin(null), { wrapper })
    act(() => result.current('b'))
    expect(pinnedIds(client)).toEqual(['a', 'c'])
    await waitFor(() => expect(requests.some((r) => r.url === '/api/conversations/b/pin')).toBe(true))
    expect(requests.find((r) => r.url === '/api/conversations/b/pin')!.body).toEqual({ pinned: false })
  })

  it('restores the cache and calls onError when the request fails', async () => {
    const onError = vi.fn()
    const refetch = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useUnpin(null, onError), { wrapper })
    act(() => result.current('b'))
    expect(pinnedIds(client)).toEqual(['a', 'c'])
    await waitFor(() => expect(onError).toHaveBeenCalled())
    expect(client.getQueryData(chatsKey)).toEqual(initial())
    // 退回去之后要重新拉一次，免得盖掉这期间到的新数据
    expect(refetch).toHaveBeenCalledWith({ queryKey: chatsKey })
  })
})
