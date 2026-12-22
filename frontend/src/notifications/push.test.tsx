import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/client', () => ({
  api: vi.fn(async () => ({ publicKey: 'BAAA' })),
  post: vi.fn(async () => undefined),
}))

import { post } from '../api/client'
import { disablePush, enablePush, turnOffPush, usePushSubscriptionRefresh } from './push'

const fresh = { endpoint: 'https://web.push.apple.com/new', unsubscribe: async () => void (current = null), toJSON: () => ({ endpoint: 'https://web.push.apple.com/new' }) }
let current: typeof fresh | null
const subscribe = vi.fn(async () => fresh)

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  const pushManager = { getSubscription: async () => current, subscribe }
  const reg = { pushManager }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve(reg),
      getRegistration: async () => reg,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  })
  vi.stubGlobal('PushManager', function PushManager() {})
  vi.stubGlobal('Notification', Object.assign(function Notification() {}, { permission: 'granted', requestPermission: async () => 'granted' }))
  vi.stubGlobal('isSecureContext', true)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

describe('push subscription on page load', () => {
  it('reports the existing subscription again', async () => {
    current = fresh
    renderHook(() => usePushSubscriptionRefresh(), { wrapper })
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/notifications/subscriptions', fresh.toJSON()))
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('subscribes again when notifications are allowed but the browser dropped the subscription (iPhone Safari does that)', async () => {
    current = null
    renderHook(() => usePushSubscriptionRefresh(), { wrapper })
    await waitFor(() => expect(subscribe).toHaveBeenCalled())
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/notifications/subscriptions', fresh.toJSON()))
  })

  it('stays off for the one who turned it off in the settings, until they turn it on again', async () => {
    current = fresh
    await turnOffPush('u1')
    expect(current).toBeNull()
    renderHook(() => usePushSubscriptionRefresh('u1'), { wrapper }).unmount()
    await new Promise((r) => setTimeout(r, 20))
    expect(subscribe).not.toHaveBeenCalled()
    // 别人在这台设备上登录：不受影响
    renderHook(() => usePushSubscriptionRefresh('u2'), { wrapper }).unmount()
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1))

    await enablePush()
    subscribe.mockClear()
    renderHook(() => usePushSubscriptionRefresh('u1'), { wrapper }).unmount()
    await waitFor(() => expect(subscribe).toHaveBeenCalled())
  })

  it('comes back after signing out and in again', async () => {
    current = fresh
    await disablePush()
    renderHook(() => usePushSubscriptionRefresh('u1'), { wrapper })
    await waitFor(() => expect(subscribe).toHaveBeenCalled())
  })
})
