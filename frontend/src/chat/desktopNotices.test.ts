import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RealtimeEvent } from '../api/types'

// 桌面版的桥在模块加载时读取（desktop/bridge.ts），所以先放好假的桥，再重新加载 realtime
async function load(bridge: Record<string, unknown>) {
  vi.stubGlobal('chatDesktop', bridge)
  vi.resetModules()
  return import('./realtime')
}

/** 头像要等一会儿才拿到：按顺序记下每次取头像，finish(i) 让第 i 次拿到 */
function slowIcons() {
  const waiting: ((icon: string | undefined) => void)[] = []
  vi.doMock('../desktop/notifyIcon', () => ({
    iconFor: () => new Promise<string | undefined>((resolve) => waiting.push(resolve)),
  }))
  return { finish: (i: number) => waiting[i](undefined) }
}

const notice = (conversationId: string, body = '明天的会') =>
  ({
    type: 'notification',
    conversationId,
    seq: null,
    occurredAt: '2026-12-10T08:00:00Z',
    data: {
      title: '吴桐',
      body,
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
  vi.doUnmock('../desktop/notifyIcon')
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

  it('a calendar reminder (no chat) still gets a key, so clicking it later works', async () => {
    const notify = vi.fn()
    const { handle } = await load({ notify })
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const reminder = {
      type: 'notification',
      conversationId: null,
      seq: null,
      occurredAt: '2026-12-10T08:00:00Z',
      data: { title: '周会', body: '10 分钟后开始', url: '/calendar?event=e1', tag: 'calendar-e1' },
    } as unknown as RealtimeEvent

    handle(new QueryClient(), 'u1', reminder)

    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ key: 'calendar-e1', title: '周会' })))
  })

  it('a chat read while the avatar is still loading does not pop up afterwards', async () => {
    const notify = vi.fn()
    const icons = slowIcons()
    const { handle } = await load({ notify, clearNotices: vi.fn() })
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const queryClient = new QueryClient()

    handle(queryClient, 'u1', notice('c1'))
    handle(queryClient, 'u1', read('c1'))
    icons.finish(0)
    await new Promise((r) => setTimeout(r, 0))

    expect(notify).not.toHaveBeenCalled()
  })

  it('when an older avatar loads last, only the newer notification is shown', async () => {
    const notify = vi.fn()
    const icons = slowIcons()
    const { handle } = await load({ notify })
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const queryClient = new QueryClient()

    handle(queryClient, 'u1', notice('c1', '第一条'))
    handle(queryClient, 'u1', notice('c1', '第二条'))
    icons.finish(1)
    icons.finish(0)
    await new Promise((r) => setTimeout(r, 0))

    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ body: '第二条' }))
  })

  it('an older shell without clearNotices is fine', async () => {
    const { handle } = await load({ notify: vi.fn() })

    expect(() => handle(new QueryClient(), 'u1', read('c1'))).not.toThrow()
  })
})
