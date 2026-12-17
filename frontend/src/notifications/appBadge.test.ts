import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { showAppBadge } from './appBadge'

const setAppBadge = vi.fn(async () => undefined)
const clearAppBadge = vi.fn(async () => undefined)

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(navigator, { setAppBadge, clearAppBadge })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('home screen icon badge', () => {
  it('shows the unread total, and clears it at zero', () => {
    vi.stubGlobal('Notification', { permission: 'granted' })
    showAppBadge(5)
    expect(setAppBadge).toHaveBeenCalledWith(5)
    showAppBadge(0)
    expect(clearAppBadge).toHaveBeenCalledTimes(1)
  })

  it('leaves the icon alone before notifications are allowed (iPhone shows no badge then)', () => {
    vi.stubGlobal('Notification', { permission: 'default' })
    showAppBadge(5)
    expect(setAppBadge).not.toHaveBeenCalled()
  })
})
