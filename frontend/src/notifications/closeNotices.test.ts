import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatsKey } from '../api/conversations'
import type { Conversation } from '../api/types'
import { closeNotices, closeReadNotices } from './closeNotices'

const shown = (tag: string) => ({ tag, close: vi.fn() })
let notices: ReturnType<typeof shown>[] = []

beforeEach(() => {
  notices = [shown('c1'), shown('c2'), shown('test')]
  vi.stubGlobal('isSecureContext', true)
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ getNotifications: async () => notices }) },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete (navigator as { serviceWorker?: unknown }).serviceWorker
})

describe('看过的会话收掉通知栏里的通知（网页推送）', () => {
  it('只收这个会话的', async () => {
    closeNotices('c1')
    await vi.waitFor(() => expect(notices[0].close).toHaveBeenCalled())
    expect(notices[1].close).not.toHaveBeenCalled()
    expect(notices[2].close).not.toHaveBeenCalled()
  })

  it('在别处已经读完的会话收掉，还有未读的、列表里没有的留着', async () => {
    const client = new QueryClient()
    client.setQueryData(chatsKey, [
      { id: 'c1', unreadCount: 0 },
      { id: 'c2', unreadCount: 3 },
    ] as Conversation[])
    await closeReadNotices(client)
    expect(notices[0].close).toHaveBeenCalled()
    expect(notices[1].close).not.toHaveBeenCalled()
    expect(notices[2].close).not.toHaveBeenCalled()
  })
})
