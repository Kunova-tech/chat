import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RealtimeEvent } from '../api/types'

// 桌面版的桥在模块加载时读取（desktop/bridge.ts），所以先放好假的桥，再重新加载 realtime
async function load(bridge: Record<string, unknown>) {
  vi.stubGlobal('chatDesktop', bridge)
  vi.resetModules()
  return import('./realtime')
}

const notice = (conversationId: string) =>
  ({
    type: 'notification',
    conversationId,
    seq: null,
    occurredAt: '2026-12-10T08:00:00Z',
    data: {
      title: '吴桐',
      body: '明天的会',
      url: `/chat/c/${conversationId}`,
      tag: conversationId,
      conversationId,
      messageId: 'm1',
      mention: false,
      senderId: 'u2',
      senderAvatarUrl: null,
    },
  }) as unknown as RealtimeEvent

const read = (conversationId: string) =>
  ({ type: 'read.updated', conversationId, seq: null, occurredAt: '2026-12-10T08:01:00Z', data: { lastReadSeq: 5 } }) as unknown as RealtimeEvent

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Windows notifications, one per chat like Teams', () => {
  it('tells the shell which chat a notification belongs to, so a newer one replaces it', async () => {
    const notify = vi.fn()
    const { handle } = await load({ notify })
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)

    handle(new QueryClient(), 'u1', notice('c1'))

    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ key: 'c1', title: '吴桐' })))
  })

  it('reading a chat (on any device) takes its notification away', async () => {
    const clearNotices = vi.fn()
    const { handle } = await load({ notify: vi.fn(), clearNotices })

    handle(new QueryClient(), 'u1', read('c1'))

    expect(clearNotices).toHaveBeenCalledWith('c1')
  })

  it('an older shell without clearNotices is fine', async () => {
    const { handle } = await load({ notify: vi.fn() })

    expect(() => handle(new QueryClient(), 'u1', read('c1'))).not.toThrow()
  })
})
