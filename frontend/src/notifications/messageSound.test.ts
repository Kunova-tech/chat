import { beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => ({ state: 'off' as string }))
vi.mock('./push', () => ({ pushState: () => Promise.resolve(push.state) }))

import type { NotificationNotice } from '../api/types'
import type { ChatDesktopBridge } from '../desktop/bridge'
import { claimSound, pageShouldSound, SOUND_GAP_MS, soundKey, viewing } from './messageSound'

const notice = (patch: Partial<NotificationNotice> = {}): NotificationNotice => ({
  title: 'Admin',
  body: '在吗',
  url: '/chat/c/c1',
  tag: 'c1',
  conversationId: 'c1',
  messageId: 'm1',
  mention: false,
  senderId: 'u1',
  senderAvatarUrl: null,
  sound: 'chime',
  ...patch,
})

const setVisibility = (state: 'visible' | 'hidden') =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })

const browser = { native: false, desktop: undefined }

beforeEach(() => {
  localStorage.clear()
  push.state = 'off'
  setVisibility('visible')
  window.history.replaceState(null, '', '/chat')
})

describe('viewing', () => {
  it('matches the open conversation only', () => {
    expect(viewing('c1', '/chat/c/c1')).toBe(true)
    expect(viewing('c1', '/t/team/c/c1')).toBe(true)
    expect(viewing('c1', '/activity/c/c1')).toBe(true)
    expect(viewing('c1', '/chat/c/c2')).toBe(false)
    expect(viewing('c1', '/chat')).toBe(false)
  })
})

describe('claimSound', () => {
  it('plays once per message and once per two seconds', () => {
    expect(claimSound('m1', 10_000)).toBe(true)
    expect(claimSound('m1', 20_000)).toBe(false)
    expect(claimSound('m2', 10_000 + SOUND_GAP_MS - 1)).toBe(false)
    expect(claimSound('m3', 10_000 + SOUND_GAP_MS)).toBe(true)
  })

  it('sounds again for every edit of the same message, once across tabs', () => {
    const edit = (noticeId: number) => soundKey(notice({ edited: true, noticeId }))
    expect(claimSound(soundKey(notice({ noticeId: 1 })), 10_000)).toBe(true)
    expect(claimSound(edit(2), 20_000)).toBe(true)
    expect(claimSound(edit(2), 30_000)).toBe(false)
    expect(claimSound(edit(3), 40_000)).toBe(true)
  })
})

describe('pageShouldSound', () => {
  it('stays quiet when the sound is off or you are looking at that conversation', async () => {
    expect(await pageShouldSound(notice({ sound: 'off' }), { ...browser, watching: true })).toBe(false)
    window.history.replaceState(null, '', '/chat/c/c1')
    expect(await pageShouldSound(notice(), { ...browser, watching: true })).toBe(false)
    expect(await pageShouldSound(notice({ conversationId: 'c2' }), { ...browser, watching: true })).toBe(true)
  })

  it('in a browser leaves the background to push notifications when they are on', async () => {
    expect(await pageShouldSound(notice(), { ...browser, watching: false })).toBe(true)
    push.state = 'on'
    expect(await pageShouldSound(notice(), { ...browser, watching: false })).toBe(false)
    expect(await pageShouldSound(notice(), { ...browser, watching: true })).toBe(true)
  })

  it('in the desktop app sounds for toasts only when the shell can silence them', async () => {
    const old = {} as ChatDesktopBridge
    const current = { pageSounds: true } as ChatDesktopBridge
    expect(await pageShouldSound(notice(), { native: false, desktop: old, watching: true })).toBe(true)
    expect(await pageShouldSound(notice(), { native: false, desktop: old, watching: false })).toBe(false)
    expect(await pageShouldSound(notice(), { native: false, desktop: current, watching: false })).toBe(true)
  })

  it('in the Android app only sounds in the foreground', async () => {
    expect(await pageShouldSound(notice(), { native: true, desktop: undefined, watching: false })).toBe(true)
    setVisibility('hidden')
    expect(await pageShouldSound(notice(), { native: true, desktop: undefined, watching: false })).toBe(false)
  })
})
