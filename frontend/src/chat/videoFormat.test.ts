import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixInfiniteDuration } from './videoDuration'
import { isAppleWebKit, pickVideoType } from './videoFormat'

/** 浏览器说自己能录哪些格式 */
function supports(...types: string[]) {
  vi.stubGlobal('MediaRecorder', { isTypeSupported: (type: string) => types.includes(type) })
}

const BOTH = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4']

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pickVideoType', () => {
  it('records mp4 on iPhone even though Safari 18.4+ also says it can do webm', () => {
    supports(...BOTH)
    expect(pickVideoType(true)).toBe('video/mp4;codecs=avc1.42E01E,mp4a.40.2')
  })

  it('records webm on Chrome / Edge / Android (Edge mp4 has no picture)', () => {
    supports(...BOTH)
    expect(pickVideoType(false)).toBe('video/webm;codecs=vp8,opus')
  })

  it('falls back to what the browser can do, or lets it choose', () => {
    supports('video/mp4')
    expect(pickVideoType(false)).toBe('video/mp4')
    supports('video/webm')
    expect(pickVideoType(true)).toBe('video/webm')
    supports()
    expect(pickVideoType(true)).toBe('')
  })

  it('knows Apple browsers by the vendor or by being on iOS', () => {
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.')
    expect(isAppleWebKit()).toBe(true)
    vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.')
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0) Chrome/158 Edg/158')
    expect(isAppleWebKit()).toBe(false)
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) CriOS/140')
    expect(isAppleWebKit()).toBe(true)
  })
})

describe('fixInfiniteDuration', () => {
  /** webm 刚读到开头：时长 Infinity */
  function webm() {
    const video = document.createElement('video')
    Object.defineProperty(video, 'duration', { value: Infinity })
    let time = 0
    Object.defineProperty(video, 'currentTime', { get: () => time, set: (t: number) => {
      time = t
    } })
    return video
  }

  it('jumps to the end and back to the first frame on timeupdate', () => {
    const video = webm()
    fixInfiniteDuration(video)
    expect(video.currentTime).toBe(1e101)
    video.dispatchEvent(new Event('timeupdate'))
    expect(video.currentTime).toBe(0.1)
  })

  it('also comes back when the browser only fires seeked (else it stays past the end, black)', () => {
    const video = webm()
    fixInfiniteDuration(video)
    video.dispatchEvent(new Event('seeked'))
    expect(video.currentTime).toBe(0.1)
    // 只跳回来一次，之后拖进度不被拉回开头
    video.currentTime = 2
    video.dispatchEvent(new Event('timeupdate'))
    video.dispatchEvent(new Event('seeked'))
    expect(video.currentTime).toBe(2)
  })
})
