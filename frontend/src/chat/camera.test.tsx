import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import { AttachmentList } from './Attachments'
import { CameraDialog } from './CameraDialog'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  URL.createObjectURL = vi.fn(() => 'blob:taken')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  FakeRecorder.latest = null
})

/** 假摄像头：每次开给一个只会被 stop 的画面轨（不能变焦，放大靠裁画面），第一次给的是 track；要了麦克风再给一个声音轨 */
function fakeCamera() {
  const track = { stop: vi.fn(), kind: 'video' }
  const made: { stop: ReturnType<typeof vi.fn>; kind: string }[] = []
  const getUserMedia = vi.fn(async (c?: MediaStreamConstraints) => {
    const tracks = [made.length ? { stop: vi.fn(), kind: 'video' } : track]
    if (c?.audio) tracks.push({ stop: vi.fn(), kind: 'audio' })
    made.push(...tracks)
    return {
      getTracks: () => [...tracks],
      getVideoTracks: () => tracks.filter((x) => x.kind === 'video'),
      getAudioTracks: () => tracks.filter((x) => x.kind === 'audio'),
      addTrack: (x: (typeof tracks)[number]) => tracks.push(x),
      removeTrack: (x: (typeof tracks)[number]) => tracks.splice(tracks.indexOf(x), 1),
    } as unknown as MediaStream
  })
  vi.stubGlobal('isSecureContext', true)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices: async () => [{ kind: 'videoinput' }, { kind: 'videoinput' }] },
  })
  return { getUserMedia, track, made }
}

/** 假的录像机：开始后马上吐一块（预热就靠它），stop 时再吐一段 mp4；empty 时什么都不吐 */
class FakeRecorder {
  static isTypeSupported = (type: string) => type.startsWith('video/mp4')
  static empty = false
  /** 最近建的一个 */
  static latest: FakeRecorder | null = null
  mimeType = 'video/mp4'
  state = 'inactive'
  /** 吐过第一块了 */
  fed = false
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstart: ((e: { timeStamp: number }) => void) | null = null
  onstop: (() => void) | null = null
  constructor() {
    FakeRecorder.latest = this
  }
  start() {
    this.state = 'recording'
    setTimeout(() => {
      this.onstart?.({ timeStamp: performance.now() })
      if (!FakeRecorder.empty) this.ondataavailable?.({ data: new Blob(['v'], { type: 'video/mp4' }) })
      this.fed = true
    })
  }
  stop() {
    this.state = 'inactive'
    if (!FakeRecorder.empty) this.ondataavailable?.({ data: new Blob(['video'], { type: 'video/mp4' }) })
    this.onstop?.()
  }
}

/** 画面有尺寸、canvas 能出 JPEG（jsdom 里都没有） */
function fakeFrames() {
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), setTransform: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['jpg'], { type: 'image/jpeg' })))
}

/** canvas 能录（jsdom 里没有 captureStream）：裁画面放大、视频消息才有 */
function fakeCanvasRecording() {
  Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', {
    configurable: true,
    value: () => ({ addTrack: vi.fn(), getTracks: () => [] }),
  })
}

afterEach(() => {
  delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream
})

const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)))
/**
 * 等到真的在录、录到了第一块：快门能按了，录像机可能还在预热，这时按下去只是先记着。
 * 不能写死等几十毫秒，机器忙的时候不够。只有真的录像机才设 onstop，预热的那个没有
 */
const recordingStarted = () =>
  waitFor(() => {
    expect(FakeRecorder.latest?.onstop).toBeTruthy()
    expect(FakeRecorder.latest?.state).toBe('recording')
    expect(FakeRecorder.latest?.fed).toBe(true)
  })
const shutter = () => screen.getByRole('button', { name: /Take photo|Stop|Start/ })

describe('CameraDialog', () => {
  it('tap the shutter: takes a photo, previews it, hands it over', async () => {
    const { getUserMedia } = fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    fakeFrames()
    const onUse = vi.fn()
    render(<CameraDialog open onClose={vi.fn()} onUse={onUse} />)
    // 摄像头和麦克风一起开（按住就能录）
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: true })))
    await waitFor(() => expect(shutter()).toBeEnabled())
    expect(screen.getByText('Tap for photo, hold for video')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Switch camera' })).toBeInTheDocument()

    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    fireEvent.pointerUp(shutter(), { clientY: 500 })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retake' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    const file = onUse.mock.calls[0][0] as File
    expect(file.type).toBe('image/jpeg')
    expect(file.name).toMatch(/^photo-\d{8}-\d{6}\.jpg$/)
  })

  it('double-tapping the picture switches between the front and back camera, like a phone camera', async () => {
    const { getUserMedia, track, made } = fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    fakeFrames()
    // 画面有了：尺寸定下来就收起模糊那帧
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    const { container } = render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    const first = (getUserMedia.mock.calls[0] as unknown as [MediaStreamConstraints])[0].video as MediaTrackConstraints
    const stage = container.ownerDocument.querySelector('.camera-stage')!
    const tap = (id: number, t: number) => {
      fireEvent.pointerDown(stage, { pointerId: id, clientX: 200, clientY: 300, timeStamp: t })
      fireEvent.pointerUp(stage, { pointerId: id, clientX: 200, clientY: 300, timeStamp: t })
    }
    const before = screen.getByLabelText('Camera view')
    tap(1, 1000)
    tap(2, 1150)
    await waitFor(() => expect(getUserMedia.mock.calls.length).toBeGreaterThan(1))
    const next = (getUserMedia.mock.calls.at(-1) as unknown as [MediaStreamConstraints])[0].video as MediaTrackConstraints
    expect(next.facingMode).not.toBe(first.facingMode)
    // 要的是 1080p
    expect(next.width).toEqual({ ideal: 1920 })
    // 只换画面：旧的摄像头关了，麦克风不关也不重新要（以前整个关掉再开，iPhone 上黑屏好一会儿）
    expect((getUserMedia.mock.calls.at(-1) as unknown as [MediaStreamConstraints])[0].audio).toBeUndefined()
    expect(track.stop).toHaveBeenCalled()
    expect(made.find((x) => x.kind === 'audio')?.stop).not.toHaveBeenCalled()
    // 换的时候冻住的那一帧模糊着盖在上面；新摄像头有画面了，盖着的就画新画面（不模糊），快门又能按；
    // video 自己稳定画了一会儿才收起（iPhone 刚开的摄像头，video 头一阵子缩在中间一小块）
    const frozen = container.ownerDocument.querySelector('.camera-frozen')!
    expect(frozen).not.toHaveAttribute('hidden')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await waitFor(() => expect(frozen).toHaveClass('is-live'))
    await waitFor(() => expect(frozen).toHaveAttribute('hidden'), { timeout: 4000 })
    expect(frozen).not.toHaveClass('is-live')
    // 新摄像头用的是一个新的 video（iPhone 上旧的那个换了画面不重新排大小）
    expect(screen.getByLabelText('Camera view')).not.toBe(before)
  })

  it('photos come from the camera itself at full size when the browser can (ImageCapture)', async () => {
    const { track } = fakeCamera()
    Object.assign(track, { readyState: 'live' })
    const full = new Blob(['full-size-photo'], { type: 'image/jpeg' })
    vi.stubGlobal('ImageCapture', class { takePhoto = async () => full })
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    fakeFrames()
    const onUse = vi.fn()
    render(<CameraDialog open onClose={vi.fn()} onUse={onUse} defaultFacing="environment" />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    fireEvent.pointerUp(shutter(), { clientY: 500 })
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }))
    expect((onUse.mock.calls[0][0] as File).size).toBe(full.size)
  })

  it('hold the shutter: records while held, stops on release', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    const onUse = vi.fn()
    render(<CameraDialog open onClose={vi.fn()} onUse={onUse} />)
    await waitFor(() => expect(shutter()).toBeEnabled())

    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    await recordingStarted()
    // 录着：正中红色计时，关闭、模式都藏起来
    expect(screen.getByRole('status')).toHaveTextContent(/^0:0\d$/)
    // 开始录，提示就藏起来（占着位置，快门不跳，和安卓 App 一样）
    expect(screen.getByText('Tap for photo, hold for video')).not.toBeVisible()
    expect(screen.queryByRole('radiogroup', { name: 'Camera mode' })).not.toBeInTheDocument()
    fireEvent.pointerUp(shutter(), { clientY: 500 })

    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record again' })).toBeInTheDocument()
    // 预览从 0.1 秒开始：iPhone 不点播放也先画出第一帧，不是一片黑
    expect(screen.getByLabelText('Preview').getAttribute('src')).toMatch(/^blob:.*#t=0\.1$/)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    const file = onUse.mock.calls[0][0] as File
    expect(file.type).toBe('video/mp4')
    expect(file.name).toMatch(/^video-\d{8}-\d{6}\.mp4$/)
  })

  it('holding the shutter and dragging up zooms in, dragging back down zooms out (like WhatsApp)', async () => {
    fakeCamera()
    fakeCanvasRecording()
    fakeFrames()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())

    fireEvent.pointerDown(shutter(), { button: 0, clientY: 700 })
    await recordingStarted()
    // 往上拉过屏幕高度的 45%：放到最大（裁画面最多 3×），预览跟着放大
    fireEvent.pointerMove(shutter(), { clientY: 700 - window.innerHeight })
    // 快门上方的「1×」录着时也在（和安卓 App 一样），跟着变
    expect(screen.getByRole('button', { name: 'Zoom 3×' })).toBeInTheDocument()
    expect(screen.getByLabelText('Camera view').style.transform).toContain('scale(3)')
    // 拉回按下的地方：1×
    fireEvent.pointerMove(shutter(), { clientY: 700 })
    expect(screen.getByLabelText('Camera view').style.transform).toContain('scale(1)')
    // 不再有「上滑锁定」：松手就停，整屏看一眼
    fireEvent.pointerUp(shutter(), { clientY: 700 })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('the 1× button switches to 2× and back; the camera zooms itself when it can', async () => {
    const { track } = fakeCamera()
    const applyConstraints = vi.fn(async () => undefined)
    Object.assign(track, { getCapabilities: () => ({ zoom: { min: 1, max: 10 }, torch: true }), applyConstraints })
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    const zoom = await screen.findByRole('button', { name: 'Zoom 1×' })
    fireEvent.pointerDown(zoom, { button: 0, clientX: 100 })
    fireEvent.pointerUp(zoom, { clientX: 100 })
    expect(await screen.findByRole('button', { name: 'Zoom 2×' })).toBeInTheDocument()
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ zoom: 2 }] })
    // 摄像头自己变焦：预览不用 CSS 放大
    expect(screen.getByLabelText('Camera view').style.transform).toContain('scale(1)')
    // 有补光灯就有闪光灯按钮
    fireEvent.click(screen.getByRole('button', { name: 'Flash' }))
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: true }] })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Zoom 2×' }), { button: 0, clientX: 100 })
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Zoom 2×' }), { clientX: 100 })
    expect(await screen.findByRole('button', { name: 'Zoom 1×' })).toBeInTheDocument()
  })

  it('video mode: a tap starts, another tap stops (no need to hold)', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.click(screen.getByRole('radio', { name: 'Video' }))
    expect(screen.getByText('Tap to start recording, tap again to stop')).toBeInTheDocument()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Start recording' }), { button: 0, clientY: 500 })
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Stop' }), { clientY: 500 })
    await recordingStarted()
    // 松手了还在录：正中红色计时
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
    // 录着时按着快门往上拉：放大，不停
    const stop = () => screen.getByRole('button', { name: 'Stop' })
    fireEvent.pointerDown(stop(), { button: 0, clientY: 500 })
    fireEvent.pointerMove(stop(), { clientY: 300 })
    fireEvent.pointerUp(stop(), { clientY: 300 })
    await wait(50)
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    // 点一下（不拖）才停
    fireEvent.pointerDown(stop(), { button: 0, clientY: 500 })
    fireEvent.pointerUp(stop(), { clientY: 502 })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('swiping sideways on the picture changes the mode', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    const { container } = render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    const stage = container.ownerDocument.querySelector('.camera-stage')!
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 300 })
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 380, clientY: 305 })
    expect(screen.getByRole('radio', { name: 'Video' })).toHaveAttribute('aria-checked', 'true')
  })

  it('video message mode: a round picture, tap to start, tap to stop, look at it in the circle, then send', async () => {
    fakeCamera()
    fakeCanvasRecording()
    fakeFrames()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    const onRound = vi.fn()
    const onClose = vi.fn()
    const { container } = render(<CameraDialog open onClose={onClose} onUse={vi.fn()} onRound={onRound} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.click(screen.getByRole('radio', { name: 'Video message' }))
    expect(container.ownerDocument.querySelector('.camera-stage')).toHaveClass('is-note')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start a video message' })).toBeEnabled())
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Start a video message' }), { button: 0, clientY: 500 })
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Stop' }), { clientY: 500 })
    await recordingStarted()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Stop' }), { button: 0, clientY: 500 })
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Stop' }), { clientY: 500 })
    // 停了先在圆里放一遍，不马上发
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
    expect(onRound).not.toHaveBeenCalled()
    expect(container.ownerDocument.querySelector('.camera-stage')).toHaveClass('is-note')
    expect(screen.getByText('Tap for sound')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect((onRound.mock.calls[0][0].file as File).name).toMatch(/^round-\d{8}-\d{6}\.mp4$/)
    expect(onClose).toHaveBeenCalled()
  })

  it('has no video message mode without a place to send it, and only photos in photo-only mode', async () => {
    fakeCamera()
    fakeCanvasRecording()
    const { rerender } = render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    expect(screen.queryByRole('radio', { name: 'Video message' })).not.toBeInTheDocument()
    rerender(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} photoOnly />)
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('works from the keyboard: press for a photo, hold for a video', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    fakeFrames()
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.keyDown(shutter(), { key: ' ' })
    fireEvent.keyUp(shutter(), { key: ' ' })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.keyDown(shutter(), { key: 'Enter' })
    await recordingStarted()
    fireEvent.keyUp(shutter(), { key: 'Enter' })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('still takes photos without the microphone, and says videos have no sound', async () => {
    const { getUserMedia } = fakeCamera()
    getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ audio: false })))
    expect(await screen.findByText('No microphone access, videos will have no sound')).toBeInTheDocument()
    expect(shutter()).toBeEnabled()
  })

  it('shows what was recorded when the recorder stops by itself, and nothing new starts while it finishes', async () => {
    fakeCamera()
    const made: FakeRecorder[] = []
    let hold = false
    vi.stubGlobal('MediaRecorder', class extends FakeRecorder {
      constructor() {
        super()
        made.push(this)
      }
      stop() {
        if (hold) this.state = 'inactive'
        else super.stop()
      }
    })
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.click(screen.getByRole('radio', { name: 'Video' }))
    const press = () => {
      fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
      fireEvent.pointerUp(shutter(), { clientY: 500 })
    }
    // 停下后编码器还没收尾：再按快门不开始新的一段
    press()
    await recordingStarted()
    const count = made.length
    hold = true
    press()
    await wait(10)
    press()
    expect(made.length).toBe(count)
    hold = false
    act(() => made.at(-1)!.onstop?.())
    fireEvent.click(await screen.findByRole('button', { name: 'Record again' }))
    await waitFor(() => expect(shutter()).toBeEnabled())

    // 录着录着自己停了：不用按，直接到预览
    press()
    await recordingStarted()
    act(() => made.at(-1)!.stop())
    expect(await screen.findByRole('button', { name: 'Record again' })).toBeInTheDocument()
  })

  it('says so when nothing got recorded and can try again', async () => {
    const { getUserMedia } = fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    FakeRecorder.empty = true
    try {
      render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
      await waitFor(() => expect(shutter()).toBeEnabled())
      fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
      // 预热一直没出数据：等满 5 秒才开始录
      await wait(5_400)
      expect(screen.getByRole('status')).toBeInTheDocument()
      fireEvent.pointerUp(shutter(), { clientY: 500 })
      expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was recorded')
      const calls = getUserMedia.mock.calls.length
      FakeRecorder.empty = false
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(getUserMedia.mock.calls.length).toBe(calls + 1))
      await waitFor(() => expect(shutter()).toBeEnabled())
    } finally {
      FakeRecorder.empty = false
    }
  }, 10_000)

  it('explains why on an insecure address and never asks for the camera', () => {
    vi.stubGlobal('isSecureContext', false)
    const getUserMedia = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('https or localhost')
    expect(shutter()).toBeDisabled()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('says the camera was blocked', async () => {
    fakeCamera().getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Camera access was blocked')
  })

  it('closes from the round button on the picture', async () => {
    fakeCamera()
    const onClose = vi.fn()
    render(<CameraDialog open onClose={onClose} onUse={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('a recorded video previews with its own play button and position bar', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    await recordingStarted()
    fireEvent.pointerUp(shutter(), { clientY: 500 })
    const play = await screen.findByRole('button', { name: 'Play' })
    expect(screen.getByRole('slider', { name: 'Playback position' })).toBeInTheDocument()
    fireEvent.click(play)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    // 播起来以后大播放键收起
    fireEvent.play(screen.getByLabelText('Preview'))
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument()
  })

  it('turns the camera off when closed', async () => {
    const { track } = fakeCamera()
    const { rerender } = render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    act(() => rerender(<CameraDialog open={false} onClose={vi.fn()} onUse={vi.fn()} />))
    expect(track.stop).toHaveBeenCalled()
  })
})

describe('videos in messages', () => {
  const base = { size: 10, width: null, height: null, image: false, thumbnail: false }
  it('shows videos as a first-frame cover that opens full screen, and keeps other files as download cards', () => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    const list: Attachment[] = [
      { ...base, id: 'v1', fileName: 'clip.mp4', mimeType: 'video/mp4' },
      { ...base, id: 'f1', fileName: 'plan.pdf', mimeType: 'application/pdf' },
    ]
    const { container } = render(<AttachmentList attachments={list} />)
    const cover = container.querySelector('video.attachment-video')!
    expect(cover).toHaveAttribute('src', '/api/files/v1/play#t=0.1')
    expect(cover).not.toHaveAttribute('controls')
    expect(screen.getByText('plan.pdf').closest('a')).toHaveAttribute('download', 'plan.pdf')
    // 点封面：整屏播放，自己的进度条
    fireEvent.click(screen.getByRole('button', { name: 'Play video: clip.mp4' }))
    expect(screen.getByRole('dialog', { name: 'Photos and videos' })).toBeInTheDocument()
    expect(screen.getByLabelText('Video: clip.mp4').tagName).toBe('VIDEO')
    expect(screen.getByRole('slider', { name: 'Playback position' })).toBeInTheDocument()
  })
})
