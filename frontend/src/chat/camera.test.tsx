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
})

/** 假摄像头：一个只会被 stop 的轨道 */
function fakeCamera() {
  const track = { stop: vi.fn(), kind: 'video' }
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }) as unknown as MediaStream)
  vi.stubGlobal('isSecureContext', true)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia, enumerateDevices: async () => [{ kind: 'videoinput' }, { kind: 'videoinput' }] },
  })
  return { getUserMedia, track }
}

/** 假的录像机：开始后马上吐一块（预热就靠它），stop 时再吐一段 mp4；empty 时什么都不吐 */
class FakeRecorder {
  static isTypeSupported = (type: string) => type.startsWith('video/mp4')
  static empty = false
  mimeType = 'video/mp4'
  state = 'inactive'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstart: ((e: { timeStamp: number }) => void) | null = null
  onstop: (() => void) | null = null
  start() {
    this.state = 'recording'
    setTimeout(() => {
      this.onstart?.({ timeStamp: performance.now() })
      if (!FakeRecorder.empty) this.ondataavailable?.({ data: new Blob(['v'], { type: 'video/mp4' }) })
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
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['jpg'], { type: 'image/jpeg' })))
}

const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)))
const shutter = () => screen.getByRole('button', { name: /Take photo|Stop/ })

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

  it('hold the shutter: records while held, stops on release', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    const onUse = vi.fn()
    render(<CameraDialog open onClose={vi.fn()} onUse={onUse} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    await wait(20) // 预热

    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    await wait(350)
    expect(screen.getByRole('status')).toHaveTextContent('/ 2:00')
    expect(screen.getByText('Slide up to lock, let go to stop')).toBeInTheDocument()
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

  it('slide up while holding locks the recording, a tap stops it', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    await wait(20)

    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    await wait(350)
    fireEvent.pointerMove(shutter(), { clientY: 400 })
    fireEvent.pointerUp(shutter(), { clientY: 400 })
    // 松手了还在录
    expect(screen.getByRole('status')).toHaveTextContent('Locked')
    expect(screen.getByText('Locked, tap to stop')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Stop' }), { button: 0, clientY: 500 })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('works from the keyboard: press for a photo, hold for a video', async () => {
    fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    fakeFrames()
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(shutter()).toBeEnabled())
    await wait(20)
    fireEvent.keyDown(shutter(), { key: ' ' })
    fireEvent.keyUp(shutter(), { key: ' ' })
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    await waitFor(() => expect(shutter()).toBeEnabled())
    await wait(20)
    fireEvent.keyDown(shutter(), { key: 'Enter' })
    await wait(350)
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
    await wait(20)
    fireEvent.pointerDown(shutter(), { button: 0, clientY: 500 })
    await wait(350)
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
