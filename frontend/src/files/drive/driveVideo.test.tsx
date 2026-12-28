import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriveItem } from '../../api/drive'
import i18n from '../../i18n'
import { DrivePreview } from './DrivePreview'

const file = (id: string, mimeType: string, thumbnail = false) =>
  ({ id, name: id, folder: false, mimeType, size: 10, image: mimeType.startsWith('image/'), thumbnail, childCount: 0, shares: [] }) as unknown as DriveItem
const items = [file('a.jpg', 'image/jpeg'), file('v.mp4', 'video/mp4', true), file('c.jpg', 'image/jpeg')]

function Preview() {
  const [index, setIndex] = useState(1)
  return <DrivePreview items={items} index={index} onIndex={setIndex} onClose={() => undefined} />
}

let play: ReturnType<typeof vi.fn>

/** 打开视频，并让它有 100 秒长、放到 50 秒（jsdom 不会真的加载） */
function openVideo() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Preview /></MemoryRouter></QueryClientProvider>)
  const video = screen.getByLabelText<HTMLVideoElement>('Video: v.mp4')
  Object.defineProperty(video, 'duration', { configurable: true, value: 100 })
  Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 50 })
  fireEvent.durationChange(video)
  return video
}
const dialog = () => screen.getByRole('dialog')

describe('a video in the Files preview', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })))
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    play = vi.fn(() => Promise.resolve())
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: play })
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: vi.fn() })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses the chat player: volume, back and forward, its own cover, and it starts when opened', () => {
    const video = openVideo()
    expect(play).toHaveBeenCalled()
    expect(video).not.toHaveAttribute('controls')
    expect(video).toHaveAttribute('poster', '/api/drive/items/v.mp4/thumbnail')
    expect(video.src).toContain('/api/drive/items/v.mp4/play')
    fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '0.4' } })
    expect(video.volume).toBe(0.4)
    fireEvent.click(screen.getByRole('button', { name: 'Forward 10 seconds' }))
    expect(video.currentTime).toBe(60)
  })

  it('arrows seek in a video and change files elsewhere; Shift+N leaves the video', async () => {
    const video = openVideo()
    fireEvent.keyDown(dialog(), { key: 'ArrowRight' })
    expect(video.currentTime).toBe(55)
    play.mockClear()
    fireEvent.keyDown(dialog(), { key: ' ' })
    expect(play).toHaveBeenCalledTimes(1)
    // 在别的弹窗里按键不动视频
    const other = document.body.appendChild(document.createElement('button'))
    fireEvent.keyDown(other, { key: 'l' })
    other.remove()
    expect(video.currentTime).toBe(55)
    fireEvent.keyDown(dialog(), { key: 'N', shiftKey: true })
    await waitFor(() => expect(screen.getByRole('img', { name: 'c.jpg' })).toBeInTheDocument())
    // 图片：左右键照旧换文件
    fireEvent.keyDown(dialog(), { key: 'ArrowLeft' })
    await waitFor(() => expect(screen.getByLabelText('Video: v.mp4')).toBeInTheDocument())
  })

  it('a double tap on the right seeks 10 seconds, and another tap keeps going; a mouse double click does not', () => {
    const video = openVideo()
    let clock = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const box = document.querySelector<HTMLElement>('.drive-preview-video')!
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 390 } as DOMRect)
    const tap = (pointerType: string) => {
      const down = new Event('pointerdown', { bubbles: true })
      Object.defineProperty(down, 'pointerType', { value: pointerType })
      fireEvent(video, down)
      fireEvent.click(video, { clientX: 350, clientY: 300 })
      clock += 150
    }
    tap('mouse')
    tap('mouse')
    expect(video.currentTime).toBe(50)
    clock += 2000
    tap('touch')
    tap('touch')
    expect(video.currentTime).toBe(60)
    tap('touch')
    expect(video.currentTime).toBe(70)
  })
})
