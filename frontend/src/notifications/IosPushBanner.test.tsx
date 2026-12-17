import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./push', () => ({ enablePush: vi.fn(async () => 'on') }))

import { IosPushBanner } from './IosPushBanner'
import { iosPushHint } from './iosPushHint'
import { enablePush } from './push'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'

/** 模拟 iPhone：在 Safari 里还是从主屏幕打开，通知问没问过 */
function phone({ standalone, permission = 'default', ua = IPHONE }: { standalone: boolean; permission?: string; ua?: string }) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: standalone && query.includes('standalone') }))
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('Notification', { permission })
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} })
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('iPhone notification hint', () => {
  it('asks Safari users to add Chat to the Home Screen', () => {
    phone({ standalone: false })
    expect(iosPushHint()).toBe('install')
  })

  it('offers to turn notifications on once opened from the Home Screen', () => {
    phone({ standalone: true })
    expect(iosPushHint()).toBe('enable')
  })

  it('says nothing once notifications were allowed or refused, or off the iPhone', () => {
    phone({ standalone: true, permission: 'granted' })
    expect(iosPushHint()).toBeNull()
    phone({ standalone: true, permission: 'denied' })
    expect(iosPushHint()).toBeNull()
    phone({ standalone: false, ua: WINDOWS })
    expect(iosPushHint()).toBeNull()
  })

  it('says nothing on an http address, where iPhone gives no push anyway', () => {
    phone({ standalone: false })
    vi.stubGlobal('isSecureContext', false)
    expect(iosPushHint()).toBeNull()
  })

  it('stays away for a week after it is closed', () => {
    phone({ standalone: false })
    render(<IosPushBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByText('Add Chat to your Home Screen to get message notifications')).toBeNull()
    expect(iosPushHint()).toBeNull()
    expect(iosPushHint(Date.now() + 8 * 24 * 60 * 60 * 1000)).toBe('install')
  })

  it('shows the three steps for adding to the Home Screen', () => {
    phone({ standalone: false })
    render(<IosPushBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'How' }))
    expect(screen.getByText('Scroll down, tap Add to Home Screen, then tap Add')).toBeTruthy()
  })

  it('turns notifications on with one tap and goes away', async () => {
    phone({ standalone: true })
    render(<IosPushBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await waitFor(() => expect(screen.queryByText('Turn on notifications to hear about new messages')).toBeNull())
    expect(enablePush).toHaveBeenCalledTimes(1)
  })

  it('explains where to allow notifications when the iPhone said no', async () => {
    phone({ standalone: true })
    vi.mocked(enablePush).mockResolvedValueOnce('denied')
    render(<IosPushBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(await screen.findByText('Notifications are off. Allow them in iPhone Settings → Notifications → Chat.')).toBeTruthy()
  })
})
