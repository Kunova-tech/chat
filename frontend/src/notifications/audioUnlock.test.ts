import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installAudioUnlock, release, resetAudioUnlock, take } from './audioUnlock'
import { startRingtone, stopRingtone } from '../calls/ringtone'

// 像 iPhone 一样：播放器只有在点按里 play() 过一次以后才能自己出声
let inGesture = false
const made: FakeAudio[] = []
class FakeAudio {
  src = ''
  muted = false
  loop = false
  paused = true
  preload = ''
  currentTime = 0
  unlocked = false
  constructor() {
    made.push(this)
  }
  play() {
    if (inGesture) this.unlocked = true
    if (!this.unlocked) return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }))
    this.paused = false
    return Promise.resolve()
  }
  pause() {
    this.paused = true
  }
  addEventListener() {}
  removeEventListener() {}
}

function tap() {
  inGesture = true
  document.dispatchEvent(new Event('touchend'))
  inGesture = false
}

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  made.length = 0
  vi.stubGlobal('Audio', FakeAudio)
  resetAudioUnlock()
})

afterEach(() => {
  stopRingtone()
  resetAudioUnlock()
  vi.unstubAllGlobals()
})

describe('unlocking audio on iPhone', () => {
  it('a call rings without a tap once the page was tapped earlier', async () => {
    installAudioUnlock()
    tap()
    await flush()
    const onBlocked = vi.fn()
    startRingtone('classic', { onBlocked })
    await flush()
    expect(onBlocked).not.toHaveBeenCalled()
    const ring = made.find((a) => a.src.includes('call-classic'))!
    expect(ring.paused).toBe(false)
    expect(ring.muted).toBe(false)
    expect(ring.loop).toBe(true)
  })

  it('without an earlier tap, says it is blocked and rings on the next tap', async () => {
    installAudioUnlock()
    const onBlocked = vi.fn()
    const onPlaying = vi.fn()
    startRingtone('classic', { onBlocked, onPlaying })
    await flush()
    expect(onBlocked).toHaveBeenCalled()
    tap()
    await flush()
    expect(onPlaying).toHaveBeenCalled()
    expect(made.find((a) => a.src.includes('call-classic'))!.paused).toBe(false)
  })

  it('reuses the same player for every message sound', async () => {
    installAudioUnlock()
    tap()
    await flush()
    const first = take('message', '/sounds/message-chime.wav')
    release('message')
    const second = take('message', '/sounds/message-drop.wav')
    expect(second).toBe(first)
  })
})
