import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ViewerVideo } from './VideoPlayer'
import { scrubTime } from './useVideoScrub'

const clip = { id: 'v', fileName: 'v.mp4', width: 1080, height: 1920, thumbnail: true, videoMs: 100_000 }

/** 假的 video：记下跳到过哪里，跳没跳完由测试说了算 */
function setup(paused = false) {
  const { container } = render(<ViewerVideo attachment={clip} current autoPlay={false} immersive />)
  const video = container.querySelector('video')!
  const state = { paused, seeking: false, seeks: [] as number[] }
  Object.defineProperty(video, 'paused', { get: () => state.paused })
  Object.defineProperty(video, 'seeking', { get: () => state.seeking })
  Object.defineProperty(video, 'currentTime', {
    get: () => state.seeks.at(-1) ?? 0,
    set: (to: number) => {
      state.seeks.push(to)
      state.seeking = true
    },
  })
  video.play = vi.fn(async () => {
    state.paused = false
  })
  video.pause = vi.fn(() => {
    state.paused = true
  })
  if (!paused) act(() => void fireEvent.play(video))
  const bar = container.querySelector<HTMLElement>('.viewer-seek')!
  // 圆点宽 12：能走的正好 100，一个像素一秒
  bar.getBoundingClientRect = () => ({ left: 0, width: 112 }) as DOMRect
  const at = (second: number) => ({ clientX: second + 6, pointerId: 1, pointerType: 'touch' })
  const done = () => {
    state.seeking = false
    fireEvent.seeked(video)
  }
  return { video, state, bar, at, done, shown: () => Number(screen.getByRole<HTMLInputElement>('slider', { name: 'Playback position' }).value) }
}

// jsdom 没有 PointerEvent，坐标和指针号会丢
beforeEach(() => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number
    pointerType: string
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 0
      this.pointerType = init.pointerType ?? ''
    }
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => vi.unstubAllGlobals())

describe('dragging the video position', () => {
  it('stays inside the video', () => {
    expect(scrubTime(-50, { left: 0, width: 112 }, 12, 100)).toBe(0)
    expect(scrubTime(56, { left: 0, width: 112 }, 12, 100)).toBe(50)
    expect(scrubTime(500, { left: 0, width: 112 }, 12, 100)).toBe(100)
  })

  it('the thumb follows the finger at once, the video makes one jump at a time', () => {
    const { video, state, bar, at, done, shown } = setup()
    fireEvent.pointerDown(bar, at(20))
    expect(shown()).toBe(20)
    fireEvent.pointerMove(bar, at(30))
    fireEvent.pointerMove(bar, at(40))
    expect(shown()).toBe(40)
    expect(state.seeks).toEqual([20])
    // 视频报的旧时间不把圆点拉回去
    fireEvent.timeUpdate(video)
    expect(shown()).toBe(40)
    done()
    expect(state.seeks).toEqual([20, 40])
    // 没有新位置就不再跳
    done()
    expect(state.seeks).toEqual([20, 40])
  })

  it('pauses while dragging and goes on from where the finger lets go, with the controls still there', () => {
    const { video, state, bar, at } = setup()
    fireEvent.pointerDown(bar, at(20))
    fireEvent.pause(video)
    expect(video.pause).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
    fireEvent.pointerMove(bar, at(60))
    fireEvent.pointerUp(bar, at(60))
    expect(state.seeks).toEqual([20, 60])
    expect(video.play).toHaveBeenCalledTimes(1)
    fireEvent.play(video)
    expect(document.querySelector('.viewer-reel-progress')).not.toHaveClass('is-hidden')
    // 之后自己暂停照旧
    fireEvent.pause(video)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })

  it('a paused video stays paused', () => {
    const still = setup(true)
    fireEvent.pointerDown(still.bar, still.at(20))
    fireEvent.pointerUp(still.bar, still.at(20))
    expect(still.video.play).not.toHaveBeenCalled()
  })

  it('does not start over when dragged to the end', () => {
    const { video, bar, at } = setup()
    fireEvent.pointerDown(bar, at(20))
    fireEvent.pointerMove(bar, at(100))
    fireEvent.pointerUp(bar, at(100))
    expect(video.play).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
  })
})
