import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../api/types'
import i18n from '../i18n'
import { AttachmentList } from './Attachments'
import { ImageViewer } from './ImageViewer'
import { ImageGallery, clampPan, dragOffset, shouldDismiss, swipeTarget } from './imageGallery'
import { stubViewport } from '../test/media'

const photo = (id: string): Attachment => ({
  id, fileName: `${id}.jpg`, mimeType: 'image/jpeg', size: 10, width: 100, height: 80, image: true, thumbnail: false,
})
const a = photo('a')
const b = photo('b')
const c = photo('c')
const clip: Attachment = { id: 'v', fileName: 'v.mp4', mimeType: 'video/mp4', size: 10, width: null, height: null, image: false, thumbnail: false }

describe('swipe rules', () => {
  const base = { width: 400, hasPrev: true, hasNext: true }

  it('turns the page when dragged far enough or flicked', () => {
    expect(swipeTarget({ ...base, dx: -150, vx: 0 })).toBe(1)
    expect(swipeTarget({ ...base, dx: 150, vx: 0 })).toBe(-1)
    // 拖得不远，但甩得快
    expect(swipeTarget({ ...base, dx: -40, vx: -0.8 })).toBe(1)
    // 拖得不远也没甩：回到原位
    expect(swipeTarget({ ...base, dx: -60, vx: -0.1 })).toBe(0)
    // 往左拖了一段又往回甩：回到原位
    expect(swipeTarget({ ...base, dx: -60, vx: 0.8 })).toBe(0)
    // 手抖一下不算甩
    expect(swipeTarget({ ...base, dx: -10, vx: -2 })).toBe(0)
  })

  it('bounces back at either end', () => {
    expect(swipeTarget({ ...base, hasNext: false, dx: -300, vx: -1 })).toBe(0)
    expect(swipeTarget({ ...base, hasPrev: false, dx: 300, vx: 1 })).toBe(0)
    expect(swipeTarget({ width: 400, hasPrev: false, hasNext: false, dx: 300, vx: 1 })).toBe(0)
  })

  it('drags freely towards a neighbour and stiffly past the end', () => {
    expect(dragOffset(-120, 400, true, true)).toBe(-120)
    const stiff = dragOffset(-120, 400, true, false)
    expect(stiff).toBeLessThan(0)
    expect(stiff).toBeGreaterThan(-120)
    // 再怎么拖也不超过宽度的 35%
    expect(Math.abs(dragOffset(-5000, 400, true, false))).toBeLessThan(140)
    expect(dragOffset(120, 400, false, true)).toBeLessThan(120)
  })

  it('closes when pulled far or flung up or down', () => {
    expect(shouldDismiss(200, 0)).toBe(true)
    expect(shouldDismiss(-200, 0)).toBe(true)
    expect(shouldDismiss(50, 0.9)).toBe(true)
    expect(shouldDismiss(50, 0.1)).toBe(false)
    expect(shouldDismiss(50, -0.9)).toBe(false)
  })

  it('keeps a zoomed picture on screen', () => {
    // 400 宽的图放大 2 倍是 800，在 400 宽的屏幕里左右各能拖 200
    expect(clampPan(500, 2, 400, 400)).toBe(200)
    expect(clampPan(-500, 2, 400, 400)).toBe(-200)
    expect(clampPan(50, 2, 400, 400)).toBe(50)
    // 放大了还没屏幕宽：不能左右拖
    expect(clampPan(50, 1.2, 200, 400)).toBe(0)
  })
})

/** 两条消息：第一条有 a、b 两张图，第二条有 c；消息列表给出整个会话的图 */
function renderConversation() {
  return render(
    <ImageGallery value={[a, b, c]}>
      <AttachmentList attachments={[a, b]} />
      <AttachmentList attachments={[c]} />
    </ImageGallery>,
  )
}

const counter = () => screen.getByRole('status')
const stage = () => screen.getByTestId('viewer-stage')

function drag(from: [number, number], to: [number, number], id = 1) {
  fireEvent.pointerDown(stage(), { pointerId: id, clientX: from[0], clientY: from[1], button: 0, pointerType: 'touch' })
  fireEvent.pointerMove(stage(), { pointerId: id, clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2, pointerType: 'touch' })
  fireEvent.pointerMove(stage(), { pointerId: id, clientX: to[0], clientY: to[1], pointerType: 'touch' })
  fireEvent.pointerUp(stage(), { pointerId: id, clientX: to[0], clientY: to[1], pointerType: 'touch' })
}

describe('image viewer', () => {
  beforeEach(() => {
    i18n.changeLanguage('en')
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  })

  it('pages through every picture in the conversation, not just one message', async () => {
    renderConversation()
    fireEvent.click(screen.getByRole('button', { name: 'View c.jpg' }))
    expect(counter()).toHaveTextContent('3 / 3')
    expect(counter()).toHaveAccessibleName('3 of 3')
    expect(screen.getByRole('img', { name: 'c.jpg' })).toBeInTheDocument()
    // 最后一张：没有「下一张」，右键也不会绕回第一张
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    await new Promise((r) => setTimeout(r, 300))
    expect(counter()).toHaveTextContent('3 / 3')

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' })
    await waitFor(() => expect(counter()).toHaveTextContent('2 / 3'))
    expect(screen.getByRole('img', { name: 'b.jpg' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    await waitFor(() => expect(counter()).toHaveTextContent('1 / 3'))
    expect(screen.queryByRole('button', { name: 'Previous' })).not.toBeInTheDocument()
  })

  it('swipes left for the next picture and right for the previous one', async () => {
    renderConversation()
    fireEvent.click(screen.getByRole('button', { name: 'View a.jpg' }))
    drag([300, 200], [100, 205])
    await waitFor(() => expect(counter()).toHaveTextContent('2 / 3'))
    drag([100, 200], [320, 195])
    await waitFor(() => expect(counter()).toHaveTextContent('1 / 3'))
    // 第一张再往右拖：回弹，还是第一张
    drag([100, 200], [320, 200])
    await new Promise((r) => setTimeout(r, 300))
    expect(counter()).toHaveTextContent('1 / 3')
    // 拖动后浏览器补的 click 不会把看图关掉
    fireEvent.click(stage())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('a two-finger pinch zooms instead of turning the page', async () => {
    renderConversation()
    fireEvent.click(screen.getByRole('button', { name: 'View a.jpg' }))
    const s = stage()
    fireEvent.pointerDown(s, { pointerId: 1, clientX: 200, clientY: 200, pointerType: 'touch' })
    fireEvent.pointerMove(s, { pointerId: 1, clientX: 180, clientY: 200, pointerType: 'touch' })
    fireEvent.pointerDown(s, { pointerId: 2, clientX: 260, clientY: 200, pointerType: 'touch' })
    fireEvent.pointerMove(s, { pointerId: 1, clientX: 60, clientY: 200, pointerType: 'touch' })
    fireEvent.pointerMove(s, { pointerId: 2, clientX: 360, clientY: 200, pointerType: 'touch' })
    expect(screen.getByRole('img', { name: 'a.jpg' }).style.transform).toContain('scale(')
    fireEvent.pointerUp(s, { pointerId: 1, clientX: 60, clientY: 200, pointerType: 'touch' })
    fireEvent.pointerUp(s, { pointerId: 2, clientX: 360, clientY: 200, pointerType: 'touch' })
    await new Promise((r) => setTimeout(r, 300))
    expect(counter()).toHaveTextContent('1 / 3')
    // 放大后单指拖动是看细节，不翻页
    drag([300, 200], [100, 200])
    await new Promise((r) => setTimeout(r, 300))
    expect(counter()).toHaveTextContent('1 / 3')
  })

  it('the mouse wheel zooms in and back out; zoomed in, dragging looks around instead of turning the page', async () => {
    renderConversation()
    fireEvent.click(screen.getByRole('button', { name: 'View a.jpg' }))
    const img = () => screen.getByRole('img', { name: 'a.jpg' })
    // 滚轮归看图用：浏览器不滚页面，按着 Ctrl 时也不缩放整页
    expect(fireEvent.wheel(stage(), { deltaY: -200, clientX: 200, clientY: 200 })).toBe(false)
    expect(img().style.transform).toContain('scale(')
    expect(screen.getByRole('dialog')).toHaveClass('is-zoomed')
    drag([300, 200], [100, 200])
    await new Promise((r) => setTimeout(r, 300))
    expect(counter()).toHaveTextContent('1 / 3')
    fireEvent.wheel(stage(), { deltaY: 5000, clientX: 200, clientY: 200 })
    expect(img().style.transform).toBe('')
    expect(screen.getByRole('dialog')).not.toHaveClass('is-zoomed')
  })

  it('pulling the picture down closes the viewer', async () => {
    renderConversation()
    fireEvent.click(screen.getByRole('button', { name: 'View b.jpg' }))
    drag([200, 200], [205, 420])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('clicking Next until the last picture takes the button away: the arrow keys still work', async () => {
    renderConversation()
    fireEvent.click(screen.getByRole('button', { name: 'View b.jpg' }))
    const next = screen.getByRole('button', { name: 'Next' })
    act(() => next.focus())
    fireEvent.click(next)
    await waitFor(() => expect(counter()).toHaveTextContent('3 / 3'))
    expect(next).not.toBeInTheDocument()
    // 焦点是翻页之后的 effect 接过来的，比画面晚一点
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus())
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    await waitFor(() => expect(counter()).toHaveTextContent('2 / 3'))
  })

  it('a single picture has no counter and does not move', async () => {
    render(<AttachmentList attachments={[a]} />)
    fireEvent.click(screen.getByRole('button', { name: 'View a.jpg' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
    drag([300, 200], [100, 200])
    await act(() => new Promise((r) => setTimeout(r, 300)))
    expect(screen.getByRole('img', { name: 'a.jpg' })).toBeInTheDocument()
  })

  it('outside a message list it pages within the one message', () => {
    render(
      <>
        <AttachmentList attachments={[a, b]} />
        <AttachmentList attachments={[c]} />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'View b.jpg' }))
    expect(counter()).toHaveTextContent('2 / 2')
  })
})

describe('videos in the viewer', () => {
  let play: ReturnType<typeof vi.fn>
  let pause: ReturnType<typeof vi.fn>
  beforeEach(() => {
    i18n.changeLanguage('en')
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    play = vi.fn(() => Promise.resolve())
    pause = vi.fn()
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: play })
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: pause })
  })

  /** 一条消息一张图 a，下一条一段视频，再下一条一张图 c */
  const renderAlbum = () =>
    render(
      <ImageGallery value={[a, clip, c]}>
        <AttachmentList attachments={[a]} />
        <AttachmentList attachments={[clip]} />
        <AttachmentList attachments={[c]} />
      </ImageGallery>,
    )

  it('swiping from a picture lands on the video like in a photo album, without starting it', async () => {
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'View a.jpg' }))
    drag([300, 200], [100, 205])
    await waitFor(() => expect(counter()).toHaveTextContent('2 / 3'))
    expect(screen.getByLabelText('Video: v.mp4')).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Playback position' })).toBeInTheDocument()
    expect(play).not.toHaveBeenCalled()
    // 视频不缩放：滚轮照常
    expect(fireEvent.wheel(stage(), { deltaY: -200 })).toBe(true)
    // 视频再往左翻到下一张图
    drag([300, 200], [100, 205])
    await waitFor(() => expect(counter()).toHaveTextContent('3 / 3'))
    expect(screen.getByRole('img', { name: 'c.jpg' })).toBeInTheDocument()
  })

  it('tapping the video in a message opens it full screen and plays it; paging away stops it', async () => {
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
    expect(counter()).toHaveTextContent('2 / 3')
    await waitFor(() => expect(play).toHaveBeenCalled())
    pause.mockClear()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'P', shiftKey: true })
    await waitFor(() => expect(counter()).toHaveTextContent('1 / 3'))
    // 停下是翻页之后的 effect 做的，比画面晚一点
    await waitFor(() => expect(pause).toHaveBeenCalled())
  })

  it('the full screen button puts the video itself full screen, and the system player where that is not allowed (iPhone)', async () => {
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
    const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
    const requestFullscreen = vi.fn(async () => undefined)
    Object.defineProperty(video, 'requestFullscreen', { configurable: true, value: requestFullscreen })
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    expect(requestFullscreen).toHaveBeenCalled()
    const webkitEnterFullscreen = vi.fn()
    Object.defineProperty(video, 'requestFullscreen', { configurable: true, value: undefined })
    Object.defineProperty(video, 'webkitEnterFullscreen', { configurable: true, value: webkitEnterFullscreen })
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    expect(webkitEnterFullscreen).toHaveBeenCalled()
    // iPhone 的 Safari 有 requestFullscreen 但不让用（fullscreenEnabled 是 false）：在点的这一下直接开系统播放器，不先去试
    const refused = vi.fn(async () => {
      throw new TypeError('not supported')
    })
    Object.defineProperty(video, 'requestFullscreen', { configurable: true, value: refused })
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false })
    try {
      webkitEnterFullscreen.mockClear()
      fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
      expect(webkitEnterFullscreen).toHaveBeenCalledTimes(1)
      expect(refused).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: undefined })
    }
  })

  /** 让视频的「停着没有」跟着 play() / pause() 变，事件也照浏览器的发（jsdom 不会真的放） */
  const live = (video: HTMLVideoElement) => {
    let paused = true
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
    play.mockImplementation(() => {
      paused = false
      fireEvent.play(video)
      return Promise.resolve()
    })
    pause.mockImplementation(() => {
      paused = true
      fireEvent.pause(video)
    })
    act(() => void video.play())
    play.mockClear()
    pause.mockClear()
    return () => paused
  }

  it('on a computer a click on the picture pauses at once and the next one plays; the bar fades and comes back with the mouse', () => {
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
    const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
    const bar = () => document.querySelector('.viewer-scrub')!
    const click = () => act(() => drag([200, 300], [200, 300]))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const paused = live(video)
      expect(bar()).not.toHaveClass('is-hidden')
      act(() => void vi.advanceTimersByTime(3000))
      expect(bar()).toHaveClass('is-hidden')
      // 鼠标动了才出来；画面变了、鼠标没动时浏览器报的那一次（位置一样）不算
      const move = (x: number, at: number) => act(() => {
        const e = new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 300 })
        Object.defineProperties(e, { pointerType: { value: 'mouse' }, timeStamp: { value: at } })
        video.dispatchEvent(e)
      })
      move(200, 1000)
      move(200, 2000)
      expect(bar()).toHaveClass('is-hidden')
      move(210, 3000)
      expect(bar()).not.toHaveClass('is-hidden')
      act(() => void vi.advanceTimersByTime(3000))
      // 藏着时点一下也是马上暂停，看图不关；停着时控制条一直在
      click()
      expect(paused()).toBe(true)
      act(() => void vi.advanceTimersByTime(5000))
      expect(bar()).not.toHaveClass('is-hidden')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      click()
      expect(paused()).toBe(false)
      fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
      expect(paused()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('in full screen the browser has its own controls, so a tap on the picture is left to them', () => {
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
    const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
    live(video)
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: video })
    try {
      act(() => drag([200, 300], [200, 300]))
      expect(pause).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
    }
  })

  it('speed steps 1× → 1.5× → 2× → 1×, and the speaker mutes and unmutes', async () => {
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
    const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed: 1×' }))
    expect(video.playbackRate).toBe(1.5)
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed: 1.5×' }))
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed: 2×' }))
    expect(video.playbackRate).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }))
    expect(video.muted).toBe(true)
    fireEvent.volumeChange(video)
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }))
    expect(video.muted).toBe(false)
  })

  /** 打开视频，并让它有 100 秒长（jsdom 不会真的加载） */
  const openLong = (at = 50) => {
    localStorage.clear()
    renderAlbum()
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
    const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
    Object.defineProperty(video, 'duration', { configurable: true, value: 100 })
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: at })
    fireEvent.durationChange(video)
    return video
  }
  const press = (key: string, more = {}) => fireEvent.keyDown(screen.getByRole('dialog'), { key, ...more })

  it('the volume slider sits in the bar; the level is kept for the next video, and dragging to 0 mutes', () => {
    const video = openLong()
    const slider = screen.getByRole('slider', { name: 'Volume' })
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: '0.4' } })
    expect(video.volume).toBe(0.4)
    expect(localStorage.getItem('chat:video-volume')).toBe('0.4')
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: '0.02' } })
    fireEvent.change(slider, { target: { value: '0' } })
    // 拖到没声音：喇叭变成静音；点一下回到拖之前的音量
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }))
    expect(video.volume).toBe(0.4)
    expect(video.muted).toBe(false)
  })

  it('has back and forward 10 second buttons and the YouTube keys; the arrows do not page away from a video', () => {
    const video = openLong()
    fireEvent.click(screen.getByRole('button', { name: 'Forward 10 seconds' }))
    expect(video.currentTime).toBe(60)
    fireEvent.click(screen.getByRole('button', { name: 'Back 10 seconds' }))
    expect(video.currentTime).toBe(50)
    press('ArrowRight')
    expect(video.currentTime).toBe(55)
    press('ArrowLeft')
    press('j')
    expect(video.currentTime).toBe(40)
    press('L')
    expect(video.currentTime).toBe(50)
    press('9')
    expect(video.currentTime).toBe(90)
    press('l')
    press('l')
    expect(video.currentTime).toBe(100)
    press('Home')
    expect(video.currentTime).toBe(0)
    press('ArrowDown')
    expect(video.volume).toBe(0.95)
    press('m')
    expect(video.muted).toBe(true)
    press('>')
    expect(video.playbackRate).toBe(1.5)
    play.mockClear()
    press('k')
    expect(play).toHaveBeenCalledTimes(1)
    // 刚拖过进度条，焦点还在上面：左右键照样 5 秒
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Playback position' }), { key: 'ArrowRight' })
    expect(video.currentTime).toBe(5)
    // Ctrl 组合键不管
    press('l', { ctrlKey: true })
    expect(video.currentTime).toBe(5)
    expect(counter()).toHaveTextContent('2 / 3')
  })

  it('on a phone a double tap on the side seeks 10 seconds, and further taps keep going', () => {
    stubViewport(true)
    let clock = 10_000
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const video = openLong()
      vi.spyOn(stage(), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 390, height: 800 } as DOMRect)
      const tapAt = (x: number) => act(() => drag([x, 300], [x, 300]))
      const paused = live(video)
      tapAt(350)
      clock += 100
      tapAt(350)
      expect(video.currentTime).toBe(60)
      clock += 400
      tapAt(350)
      expect(video.currentTime).toBe(70)
      expect(document.querySelector('.viewer-flash.is-forward')).toHaveTextContent('20 seconds')
      clock += 2000
      tapAt(30)
      clock += 100
      tapAt(30)
      expect(video.currentTime).toBe(60)
      act(() => {
        vi.advanceTimersByTime(300)
      })
      // 第一下先停住，第二下接着放：快进、倒退完还在播
      expect(paused()).toBe(false)
      expect(video).not.toHaveClass('is-fill')
    } finally {
      vi.useRealTimers()
      now.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('on a phone it is like FB Reels: thin bar at the bottom, a tap pauses or plays, a double tap fills or fits', async () => {
    stubViewport(true)
    let clock = 10_000
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      renderAlbum()
      fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
      const dialog = screen.getByRole('dialog')
      const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
      expect(dialog).toHaveClass('is-immersive')
      // 没有玻璃控制条、回复框、缩略图；最下面是细进度条，右边一列有静音；倍速在 ⋯ 里
      expect(document.querySelector('.viewer-scrub')).toBeNull()
      expect(document.querySelector('.viewer-reel-progress')).not.toBeNull()
      expect(document.querySelector('.viewer-thumbs')).toBeNull()
      expect(screen.queryByRole('textbox')).toBeNull()
      const paused = live(video)
      expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'More' }))
      fireEvent.click(screen.getByRole('button', { name: 'Playback speed 1×' }))
      expect(video.playbackRate).toBe(1.5)
      // 播着时点一下画面：马上暂停，不等；再点马上接着放
      act(() => drag([200, 300], [200, 300]))
      expect(paused()).toBe(true)
      clock += 1000
      act(() => drag([200, 300], [200, 300]))
      expect(paused()).toBe(false)
      // 双击：铺满 / 完整换一下，原来在播的还在播
      clock += 1000
      expect(video).not.toHaveClass('is-fill')
      act(() => drag([200, 300], [200, 300]))
      clock += 100
      act(() => drag([200, 300], [200, 300]))
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(video).toHaveClass('is-fill')
      expect(paused()).toBe(false)
      clock += 1000
      act(() => drag([200, 300], [200, 300]))
      clock += 100
      act(() => drag([200, 300], [200, 300]))
      expect(video).not.toHaveClass('is-fill')
    } finally {
      vi.useRealTimers()
      now.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('on a phone only the picture is left while it plays; a tap pauses and brings back, play and forward', () => {
    stubViewport(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const video = openLong()
      const dialog = screen.getByRole('dialog')
      // 还没放过：中间只有播放键
      expect(screen.queryByRole('button', { name: 'Forward 10 seconds' })).toBeNull()
      const paused = live(video)
      expect(dialog).toHaveClass('is-bare')
      expect(document.querySelector('.viewer-reel-progress')).toHaveClass('is-hidden')
      act(() => drag([200, 300], [200, 300]))
      expect(paused()).toBe(true)
      expect(dialog).not.toHaveClass('is-bare')
      // 刚出来的键先点不到（双击的第二下还算点画面），过 300 毫秒才行
      expect(document.querySelector('.viewer-center')).not.toHaveClass('is-ready')
      act(() => void vi.advanceTimersByTime(300))
      expect(document.querySelector('.viewer-center')).toHaveClass('is-ready')
      // 倒退、快进完还停着
      fireEvent.click(screen.getByRole('button', { name: 'Forward 10 seconds' }))
      expect(video.currentTime).toBe(60)
      fireEvent.click(screen.getByRole('button', { name: 'Back 10 seconds' }))
      fireEvent.click(screen.getByRole('button', { name: 'Back 10 seconds' }))
      expect(video.currentTime).toBe(40)
      expect(paused()).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'Play' }))
      expect(paused()).toBe(false)
      expect(dialog).toHaveClass('is-bare')
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('opening a video does not go full screen; turning the phone sideways does for a landscape video, and back upright exits', () => {
    stubViewport(true)
    const requestFullscreen = vi.fn(async () => undefined)
    const exitFullscreen = vi.fn(async () => undefined)
    Object.defineProperty(HTMLVideoElement.prototype, 'requestFullscreen', { configurable: true, value: requestFullscreen })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen })
    const orientation = Object.assign(new EventTarget(), { type: 'portrait-primary' })
    Object.defineProperty(window.screen, 'orientation', { configurable: true, value: orientation })
    const turn = (type: string) => {
      orientation.type = type
      act(() => {
        orientation.dispatchEvent(new Event('change'))
      })
    }
    const open = (w: number, h: number) => {
      const view = renderAlbum()
      fireEvent.click(screen.getByRole('button', { name: 'Play video: v.mp4' }))
      const video = document.querySelector<HTMLVideoElement>('video[aria-label]')!
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: w })
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: h })
      fireEvent.loadedMetadata(video)
      fireEvent.play(video)
      return { view, video }
    }
    try {
      // 竖拍的：转横也不全屏
      const tall = open(720, 1280)
      turn('landscape-primary')
      expect(requestFullscreen).not.toHaveBeenCalled()
      turn('portrait-primary')
      tall.view.unmount()
      // 横拍的：点开不全屏，转横才全屏，转回竖着退出
      const { view, video } = open(1920, 1080)
      expect(requestFullscreen).not.toHaveBeenCalled()
      // 暂停（按钮出来了）再转横：真全屏，按钮也马上藏起来（iPhone 不让全屏时只剩画面）
      fireEvent.pause(video)
      expect(screen.getByRole('dialog')).not.toHaveClass('is-bare')
      turn('landscape-primary')
      expect(requestFullscreen).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('dialog')).toHaveClass('is-bare')
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: video })
      turn('portrait-primary')
      expect(exitFullscreen).toHaveBeenCalledTimes(1)
      view.unmount()
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
      Object.defineProperty(HTMLVideoElement.prototype, 'requestFullscreen', { configurable: true, value: undefined })
      Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: undefined })
      Object.defineProperty(window.screen, 'orientation', { configurable: true, value: undefined })
      vi.unstubAllGlobals()
    }
  })

  it('outside a message list the video pages with the pictures of its own message', () => {
    render(<AttachmentList attachments={[a, clip]} />)
    fireEvent.click(screen.getByRole('button', { name: 'View a.jpg' }))
    // 相册里图和视频按发的顺序排，翻的顺序和看到的一样
    expect(counter()).toHaveTextContent('1 / 2')
  })
})

describe('photo and video album in a message', () => {
  beforeEach(() => {
    i18n.changeLanguage('en')
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: vi.fn(() => Promise.resolve()) })
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: vi.fn() })
  })

  const clipOf = (id: string): Attachment => ({ ...clip, id, fileName: `${id}.mp4` })

  it('one picture or one video stays on its own, not in an album', () => {
    const { container, unmount } = render(<AttachmentList attachments={[a]} />)
    expect(container.querySelector('.attachment-album')).toBeNull()
    expect(container.querySelector('.attachment-images.is-single')).not.toBeNull()
    unmount()
    const video = render(<AttachmentList attachments={[clip]} />)
    expect(video.container.querySelector('.attachment-album')).toBeNull()
    expect(video.container.querySelector('.attachment-video-open.is-tile')).toBeNull()
  })

  it('pictures and videos go into one grid in the order they were sent', () => {
    const { container } = render(<AttachmentList attachments={[a, clip, b]} />)
    const album = container.querySelector('.attachment-album')!
    expect(album.getAttribute('data-count')).toBe('3')
    const tiles = [...album.querySelectorAll('.album-tile')]
    expect(tiles.map((t) => t.querySelector('button')!.getAttribute('aria-label'))).toEqual([
      'View a.jpg', 'Play video: v.mp4', 'View b.jpg',
    ])
    expect(album.querySelector('.attachment-video-open.is-tile')).not.toBeNull()
    expect(container.querySelector('.album-more')).toBeNull()
  })

  it('a video with a server poster shows the picture and the stored duration, without a video element', () => {
    const posted: Attachment = { ...clip, id: 'pv', fileName: 'pv.mp4', thumbnail: true, width: 180, height: 320, videoMs: 65_000 }
    const { container } = render(<AttachmentList attachments={[posted, a]} />)
    const poster = container.querySelector('img.attachment-video.is-poster')!
    expect(poster.getAttribute('src')).toBe('/api/files/pv/thumbnail')
    expect(container.querySelectorAll('video')).toHaveLength(0)
    expect(container.querySelector('.attachment-video-time')).toHaveTextContent('1:05')
    // 一个视频时按画面比例占位
    const single = render(<AttachmentList attachments={[posted]} />).container.querySelector('img.attachment-video')!
    expect(single.getAttribute('width')).toBe('180')
    expect(single.getAttribute('height')).toBe('320')
    // 老视频没有封面：照旧用 video 画第一帧
    expect(render(<AttachmentList attachments={[clip]} />).container.querySelector('video.attachment-video')).not.toBeNull()
  })

  it('a single video without a poster takes the shape of its picture once the start is read', () => {
    const { container } = render(<AttachmentList attachments={[clip]} />)
    const video = container.querySelector('video.attachment-video') as HTMLVideoElement
    // 读到开头以前：还不知道比例，照原来的框
    expect(video.classList.contains('is-sized')).toBe(false)
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 720 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1280 })
    fireEvent.loadedMetadata(video)
    expect(video.classList.contains('is-sized')).toBe(true)
    expect(video.style.getPropertyValue('--ar')).toBe('0.5625')
    // 相册格子里的不用（格子本来就裁成方的）
    const grid = render(<AttachmentList attachments={[clip, a]} />).container.querySelector('.album-tile video') as HTMLVideoElement
    Object.defineProperty(grid, 'videoWidth', { configurable: true, value: 720 })
    Object.defineProperty(grid, 'videoHeight', { configurable: true, value: 1280 })
    fireEvent.loadedMetadata(grid)
    expect(grid.classList.contains('is-sized')).toBe(false)
  })

  it('more than four shows four tiles, +N on the last, and the viewer still pages through all of them', async () => {
    const many = [a, b, c, ...['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7'].map(clipOf)]
    const { container } = render(<AttachmentList attachments={many} />)
    expect(container.querySelectorAll('.album-tile')).toHaveLength(4)
    expect(container.querySelectorAll('video')).toHaveLength(1)
    expect(container.querySelector('.album-more')).toHaveTextContent('+6')
    expect(screen.getByText('6 more, open to keep swiping')).toBeInTheDocument()
    // 点「+6」那格（第 4 个）：从它开始，能一直翻到第 10 个
    fireEvent.click(screen.getByRole('button', { name: 'Play video: v1.mp4' }))
    expect(counter()).toHaveTextContent('4 / 10')
    for (let i = 5; i <= 10; i++) {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'N', shiftKey: true })
      await waitFor(() => expect(counter()).toHaveTextContent(`${i} / 10`))
    }
  })
})

describe('loading a big photo', () => {
  /** 记下页面里 new Image() 预先下载的地址，测试里手动「下载完」 */
  class FakeImage {
    static made: FakeImage[] = []
    onload: (() => void) | null = null
    src = ''
    constructor() {
      FakeImage.made.push(this)
    }
  }
  const finish = (src: string) => act(() => {
    FakeImage.made.filter((i) => i.src === src).forEach((i) => i.onload?.())
  })
  const big: Attachment = {
    id: 'big', fileName: 'big.jpg', mimeType: 'image/jpeg', size: 8_000_000, width: 4000, height: 3000, image: true, thumbnail: true,
  }

  beforeEach(() => {
    FakeImage.made = []
    vi.stubGlobal('Image', FakeImage)
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  })

  it('shows the chat thumbnail stretched to size until the screen version is in, then swaps it in', () => {
    render(<ImageViewer images={[big]} currentId="big" onShow={() => {}} onClose={() => {}} />)
    const img = screen.getByRole('img', { name: 'big.jpg' })
    expect(img).toHaveAttribute('src', '/api/files/big/thumbnail')
    expect(img).toHaveClass('is-placeholder')
    expect(img.style.maxWidth).toBe('min(100%, 4000px)')

    finish('/api/files/big/play')
    expect(img).toHaveAttribute('src', '/api/files/big/play')
    expect(img).not.toHaveClass('is-placeholder')
  })

  afterEach(() => vi.unstubAllGlobals())
})
