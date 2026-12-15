import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, Message } from '../api/types'
import i18n from '../i18n'
import { AttachmentList } from './Attachments'
import { clampZoom, nextPreset, zoomForDrag, zoomForPinch, zoomLabel, zoomRange, ZoomFeed, snapshot, type ZoomRange } from './cameraZoom'
import { previewOf } from './lastMessage'
import { attachmentLabel } from './quoteMedia'
import { RoundVideo } from './RoundVideo'
import { VoicePlayer } from './VoicePlayer'

const digital: ZoomRange = { min: 1, max: 3, hardware: false, torch: false }
const lens: ZoomRange = { min: 0.5, max: 8, hardware: true, torch: true }

describe('放大', () => {
  it('摄像头能变焦就用它的范围（最多 8×），不能就裁画面（最多 3×）', () => {
    const track = (caps: object) => ({ getCapabilities: () => caps }) as unknown as MediaStreamTrack
    expect(zoomRange(track({ zoom: { min: 0.5, max: 30 }, torch: true }))).toEqual(lens)
    expect(zoomRange(track({}))).toEqual(digital)
    expect(zoomRange(undefined)).toEqual(digital)
  })

  it('按着快门往上拉：拉到 45% 屏高是最大，拉一半是按比例的一半，往下拉回去变小，不超出范围', () => {
    expect(zoomForDrag(1, 0, 400, digital)).toBe(1)
    expect(zoomForDrag(1, 400, 400, digital)).toBe(3)
    expect(zoomForDrag(1, 200, 400, digital)).toBeCloseTo(Math.sqrt(3))
    expect(zoomForDrag(1, 2000, 400, digital)).toBe(3)
    expect(zoomForDrag(2, -400, 400, digital)).toBe(1)
  })

  it('两指捏合、「1×」按钮、倍数的写法', () => {
    expect(zoomForPinch(1, 100, 250, digital)).toBe(2.5)
    expect(zoomForPinch(2, 100, 10, digital)).toBe(1)
    expect(nextPreset(1, digital)).toBe(2)
    expect(nextPreset(2, digital)).toBe(1)
    expect(nextPreset(0.5, lens)).toBe(1)
    expect(nextPreset(2, lens)).toBe(0.5)
    expect(clampZoom(9, lens)).toBe(8)
    expect(zoomLabel(1)).toBe('1×')
    expect(zoomLabel(2.43)).toBe('2.4×')
    expect(zoomLabel(0.5)).toBe('0.5×')
  })
})

const round = { id: 'r1', fileName: 'round.mp4', mimeType: 'video/mp4', size: 9, image: false, thumbnail: true, round: true, videoMs: 12_400 } as Attachment

describe('聊天里的视频消息', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('画成一个圆，不进相册、不是文件卡片；左下写时长', () => {
    const { container } = render(<AttachmentList attachments={[round]} />)
    expect(container.querySelector('.round-video video')).toHaveAttribute('src', '/api/files/r1/play')
    expect(container.querySelector('.attachment-album, .attachment-images, .attachment-video')).toBeNull()
    expect(screen.queryByText('round.mp4')).not.toBeInTheDocument()
    expect(container.querySelector('.round-video-time')).toHaveTextContent('0:12')
  })

  it('点一下带声音从头放、圆变大；放的时候点开语音，视频停下（同一时间只有一个有声音）', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'))
    })
    const { container } = render(<RoundVideo attachment={round} />)
    const video = container.querySelector('video')!
    fireEvent.click(screen.getByRole('button', { name: 'Play video message' }))
    expect(play).toHaveBeenCalled()
    expect(video.muted).toBe(false)
    expect(video.loop).toBe(false)
    expect(container.querySelector('.round-video')).toHaveClass('is-sounding')
    expect(screen.getByRole('button', { name: 'Pause video message' })).toBeInTheDocument()

    // 开始放一段语音：视频消息被暂停
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Blob(['a'])))
    URL.createObjectURL = vi.fn(() => 'blob:voice')
    const voice = { id: 'v1', fileName: 'voice.webm', mimeType: 'audio/webm', size: 1, image: false, durationMs: 3000 } as Attachment
    render(<VoicePlayer attachment={voice} />)
    fireEvent.click(screen.getByRole('button', { name: 'Play voice message' }))
    await vi.waitFor(() => expect(pause.mock.contexts).toContain(video))
  })

  it('会话列表、引用写「视频消息」', () => {
    const message = { id: 'm1', seq: 3, senderId: 'u1', body: '', attachments: [round] } as unknown as Message
    expect(previewOf(message)).toMatchObject({ kind: 'round', text: '0:12' })
    expect(attachmentLabel(round, i18n.t)).toBe('Video message')
  })
})

describe('视频消息录进去的画面', () => {
  it('前置摄像头左右翻过来画（和录的时候看到的一样），后置不翻', () => {
    const calls: number[][] = []
    const ctx = { setTransform: (...a: number[]) => calls.push(a), drawImage: vi.fn() }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement
    const feed = new ZoomFeed(video, 480, 480)
    feed.mirror = true
    feed.draw()
    expect(calls.at(-1)).toEqual([-1, 0, 0, 1, 480, 0])
    feed.mirror = false
    feed.draw()
    expect(calls.at(-1)).toEqual([1, 0, 0, 1, 0, 0])
    feed.stop()
  })
})

describe('前置摄像头拍的照片', () => {
  it('左右翻过来存（和取景时看到的一样），后置不翻', () => {
    const calls: number[][] = []
    const ctx = { setTransform: (...a: number[]) => calls.push(a), drawImage: vi.fn() }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement
    snapshot(video, 1, true)
    expect(calls).toEqual([[-1, 0, 0, 1, 640, 0]])
    snapshot(video, 1)
    expect(calls).toHaveLength(1)
  })
})
