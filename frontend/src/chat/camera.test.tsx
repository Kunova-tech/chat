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
  onstop: (() => void) | null = null
  start() {
    this.state = 'recording'
    if (!FakeRecorder.empty) setTimeout(() => this.ondataavailable?.({ data: new Blob(['v'], { type: 'video/mp4' }) }))
  }
  stop() {
    this.state = 'inactive'
    if (!FakeRecorder.empty) this.ondataavailable?.({ data: new Blob(['video'], { type: 'video/mp4' }) })
    this.onstop?.()
  }
}

describe('CameraDialog', () => {
  it('records a video, previews it, then hands it over as a file', async () => {
    const { getUserMedia, track } = fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    const onUse = vi.fn()
    const onClose = vi.fn()
    render(<CameraDialog open onClose={onClose} onUse={onUse} />)
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled())
    expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ audio: false }))

    // 换成录视频：重新打开摄像头，这次带麦克风
    fireEvent.click(screen.getByRole('radio', { name: 'Video' }))
    await waitFor(() => expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ audio: true })))
    expect(track.stop).toHaveBeenCalled()
    // 两个摄像头才有「切换」
    expect(await screen.findByRole('button', { name: 'Switch camera' })).toBeInTheDocument()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Start recording' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    expect(screen.getByRole('status')).toHaveTextContent('/ 2:00')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))

    // 先看一眼：重录或用这段
    expect(await screen.findByRole('button', { name: 'Use video' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record again' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Use video' }))
    const file = onUse.mock.calls[0][0] as File
    expect(file.type).toBe('video/mp4')
    expect(file.name).toMatch(/^video-\d{8}-\d{6}\.mp4$/)
    expect(onClose).toHaveBeenCalled()
  })

  it('says so when nothing got recorded and can try again', async () => {
    const { getUserMedia } = fakeCamera()
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    FakeRecorder.empty = true
    try {
      render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
      fireEvent.click(screen.getByRole('radio', { name: 'Video' }))
      // 预热一直没出数据：等满 5 秒也放行
      await waitFor(() => expect(screen.getByRole('button', { name: 'Start recording' })).toBeEnabled(), { timeout: 7_000 })
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was recorded')
      const calls = getUserMedia.mock.calls.length
      FakeRecorder.empty = false
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(getUserMedia.mock.calls.length).toBe(calls + 1))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Start recording' })).toBeEnabled())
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
    expect(screen.getByRole('button', { name: 'Take photo' })).toBeDisabled()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('says the camera was blocked', async () => {
    fakeCamera().getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Camera access was blocked')
  })

  it('turns the camera off when closed', async () => {
    const { track } = fakeCamera()
    const { rerender } = render(<CameraDialog open onClose={vi.fn()} onUse={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Take photo' })).toBeEnabled())
    act(() => rerender(<CameraDialog open={false} onClose={vi.fn()} onUse={vi.fn()} />))
    expect(track.stop).toHaveBeenCalled()
  })
})

describe('videos in messages', () => {
  const base = { size: 10, width: null, height: null, image: false, thumbnail: false }
  it('plays videos in place and keeps other files as download cards', () => {
    const list: Attachment[] = [
      { ...base, id: 'v1', fileName: 'clip.mp4', mimeType: 'video/mp4' },
      { ...base, id: 'f1', fileName: 'plan.pdf', mimeType: 'application/pdf' },
    ]
    render(<AttachmentList attachments={list} />)
    const video = screen.getByLabelText('Video: clip.mp4')
    expect(video.tagName).toBe('VIDEO')
    expect(video).toHaveAttribute('src', '/api/files/v1#t=0.1')
    expect(video).toHaveAttribute('controls')
    expect(screen.getByText('plan.pdf').closest('a')).toHaveAttribute('download', 'plan.pdf')
  })
})
