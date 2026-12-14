import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api/client', () => ({
  api: vi.fn(async () => ({ publicKey: 'BAAA' })),
  post: vi.fn(async () => undefined),
}))

import { post } from '../api/client'
import { usePushSubscriptionRefresh } from './push'

const fresh = { endpoint: 'https://web.push.apple.com/new', toJSON: () => ({ endpoint: 'https://web.push.apple.com/new' }) }
let current: typeof fresh | null
const subscribe = vi.fn(async () => fresh)

beforeEach(() => {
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
})
