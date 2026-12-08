import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureScreen, captureSupport, screenshotName } from './captureWeb'

function stubDisplayMedia(impl: () => Promise<MediaStream>) {
  const getDisplayMedia = vi.fn(impl)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } })
  return getDisplayMedia
}

beforeEach(() => vi.stubGlobal('isSecureContext', true))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
})

describe('web screenshot', () => {
  it('says why it cannot capture: LAN address, or no screen sharing at all (phones)', () => {
    vi.stubGlobal('isSecureContext', false)
    expect(captureSupport()).toBe('insecure')
    vi.stubGlobal('isSecureContext', true)
    expect(captureSupport()).toBe('unsupported')
    stubDisplayMedia(async () => ({}) as MediaStream)
    expect(captureSupport()).toBe('ok')
  })

  it('names the file after the time it was taken', () => {
    expect(screenshotName('截图', new Date(2026, 11, 8, 9, 5, 3))).toBe('截图-20261208-090503.png')
  })

  it('returns nothing when the user cancels the browser picker', async () => {
    stubDisplayMedia(async () => {
      throw new DOMException('denied', 'NotAllowedError')
    })
    await expect(captureScreen('s.png')).resolves.toBeNull()
  })

  it('grabs one frame as a PNG and stops sharing right away', async () => {
    const track = { stop: vi.fn() }
    const getDisplayMedia = stubDisplayMedia(async () => ({ getTracks: () => [track] }) as unknown as MediaStream)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1920)
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1080)
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'], { type: 'image/png' })))
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const pending = captureScreen('shot.png')
    await vi.runAllTimersAsync()
    const file = await pending
    vi.useRealTimers()
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }))
    expect(file?.name).toBe('shot.png')
    expect(file?.type).toBe('image/png')
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1920, 1080)
    expect(track.stop).toHaveBeenCalled()
  })

  it('still stops sharing when no frame comes through', async () => {
    const track = { stop: vi.fn() }
    stubDisplayMedia(async () => ({ getTracks: () => [track] }) as unknown as MediaStream)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const pending = captureScreen('shot.png')
    const check = expect(pending).rejects.toThrow('no frame')
    await vi.runAllTimersAsync()
    await check
    vi.useRealTimers()
    expect(track.stop).toHaveBeenCalled()
  })
})
