import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRingCard, stopRingtone } from './ringtone'

// jsdom 没有 Media Session：补一个假的，记下设了什么
class FakeMetadata {
  init: MediaMetadataInit
  constructor(init: MediaMetadataInit) {
    this.init = init
  }
}

let session: { metadata: FakeMetadata | null; setActionHandler: ReturnType<typeof vi.fn> }

beforeEach(() => {
  session = { metadata: null, setActionHandler: vi.fn() }
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, get: () => session })
  vi.stubGlobal('MediaMetadata', FakeMetadata)
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'mediaSession')
})

describe('ring card on the lock screen', () => {
  it('shows who is calling with their photo, and drops the skip buttons', () => {
    setRingCard({ title: '梁志坚 来电', subtitle: '多媒体部 · 语音通话', avatarUrl: '/api/users/u2/avatar/3' })
    expect(session.metadata?.init).toEqual({
      title: '梁志坚 来电',
      artist: '多媒体部 · 语音通话',
      album: 'Chat',
      artwork: [{ src: `${location.origin}/api/users/u2/avatar/3` }],
    })
    expect(session.setActionHandler).toHaveBeenCalledWith('seekforward', null)
    expect(session.setActionHandler).toHaveBeenCalledWith('seekbackward', null)
  })

  it('uses the app icon when the caller has no photo', () => {
    setRingCard({ title: 'Hong is calling', subtitle: 'Voice call' })
    expect(session.metadata?.init.artwork).toEqual([{ src: `${location.origin}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' }])
  })

  it('clears the card when the ringing stops', () => {
    setRingCard({ title: 'Hong is calling', subtitle: 'Voice call' })
    stopRingtone()
    expect(session.metadata).toBeNull()
  })

  it('does nothing where the browser has no Media Session', () => {
    Reflect.deleteProperty(navigator, 'mediaSession')
    expect(() => setRingCard({ title: 'x', subtitle: 'y' })).not.toThrow()
  })
})
