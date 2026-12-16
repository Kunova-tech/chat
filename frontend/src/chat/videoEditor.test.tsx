import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VideoEditor } from './VideoEditor'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})

afterEach(() => vi.restoreAllMocks())

/** 装作浏览器读到了视频开头：640×360、10 秒 */
function loaded() {
  const video = document.querySelector('video')!
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 })
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 360 })
  Object.defineProperty(video, 'duration', { configurable: true, value: 10 })
  fireEvent.loadedMetadata(video)
}

describe('VideoEditor', () => {
  it('on a computer it lies over just the chat (where the send preview was), not a box in the middle', () => {
    const { unmount } = render(<VideoEditor src="blob:clip" onClose={vi.fn()} onDone={vi.fn()} />)
    expect(document.querySelector('.image-editor-dialog')).not.toHaveClass('is-pane')
    unmount()
    render(<VideoEditor src="blob:clip" place={{ top: 60, left: 300, width: 900, height: 740 }} onClose={vi.fn()} onDone={vi.fn()} />)
    const pane = document.querySelector<HTMLElement>('.image-editor-dialog')!
    expect(pane).toHaveClass('is-pane')
    expect([pane.style.top, pane.style.left, pane.style.width, pane.style.height]).toEqual(['60px', '300px', '900px', '740px'])
  })

  it('hands back null when nothing was changed (send the original)', () => {
    const onDone = vi.fn()
    render(<VideoEditor src="blob:clip" onClose={vi.fn()} onDone={onDone} />)
    loaded()
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledWith(null)
  })

  it('trims both ends with the keyboard, turns, flips and picks a ratio', () => {
    const onDone = vi.fn()
    render(<VideoEditor src="blob:clip" onClose={vi.fn()} onDone={onDone} />)
    loaded()
    const start = screen.getByRole('slider', { name: 'Start' })
    const end = screen.getByRole('slider', { name: 'End' })
    // Shift+→ 一下一秒
    fireEvent.keyDown(start, { key: 'ArrowRight', shiftKey: true })
    fireEvent.keyDown(start, { key: 'ArrowRight', shiftKey: true })
    fireEvent.keyDown(end, { key: 'ArrowLeft', shiftKey: true })
    expect(start).toHaveAttribute('aria-valuenow', '2000')
    expect(end).toHaveAttribute('aria-valuenow', '9000')
    expect(screen.getByText('0:02 – 0:09, 0:07 in all')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rotate left' }))
    fireEvent.click(screen.getByRole('button', { name: 'Flip' }))
    fireEvent.click(screen.getByRole('button', { name: '1:1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledWith({
      startMs: 2000, endMs: 9000, turn: 3, flip: true,
      // 原画面 640×360 里中间一块 360×360
      crop: { x: 140, y: 0, w: 360, h: 360 },
    })
  })

  it('keeps at least half a second', () => {
    render(<VideoEditor src="blob:clip" onClose={vi.fn()} onDone={vi.fn()} />)
    loaded()
    const start = screen.getByRole('slider', { name: 'Start' })
    for (let i = 0; i < 12; i++) fireEvent.keyDown(start, { key: 'ArrowRight', shiftKey: true })
    expect(start).toHaveAttribute('aria-valuenow', '9500')
  })

  it('opens with the last edit to keep changing it', () => {
    const onDone = vi.fn()
    const last = { startMs: 1000, endMs: 4000, crop: null, turn: 0 as const, flip: true }
    render(<VideoEditor src="blob:clip" initial={last} onClose={vi.fn()} onDone={onDone} />)
    loaded()
    expect(screen.getByRole('slider', { name: 'Start' })).toHaveAttribute('aria-valuenow', '1000')
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledWith(null)
  })
})
