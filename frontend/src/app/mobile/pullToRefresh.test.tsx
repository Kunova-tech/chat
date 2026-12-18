import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { PullToRefresh } from './PullToRefresh'
import { PULL_READY, rubber } from './pullDistance'

function Page({ onRefresh, enabled = true, sound = false }: { onRefresh: () => Promise<unknown>; enabled?: boolean; sound?: boolean }) {
  const main = useRef<HTMLElement>(null)
  return (
    <>
      <main ref={main} data-testid="main">
        <ul>
          <li>聊天</li>
        </ul>
      </main>
      <PullToRefresh scroller={main} enabled={enabled} sound={sound} onRefresh={onRefresh} />
    </>
  )
}

/** jsdom 的 TouchEvent 不收 touches：自己做一个带 touches 的事件 */
function touch(el: Element, type: string, points: { x: number; y: number }[]) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'touches', { value: points.map((p) => ({ clientX: p.x, clientY: p.y })) })
  act(() => {
    el.dispatchEvent(e)
  })
}

/** 从 (100, 100) 往下拉 dy 像素（分几步），再松手 */
function pull(el: Element, dy: number, { dx = 0, release = 'touchend' } = {}) {
  touch(el, 'touchstart', [{ x: 100, y: 100 }])
  for (let i = 1; i <= 5; i++) touch(el, 'touchmove', [{ x: 100 + (dx * i) / 5, y: 100 + (dy * i) / 5 }])
  touch(el, release, [])
}

/** 手指要走多远，圆圈才刚好拉够 */
const fingerFor = (distance: number) => {
  let raw = 0
  while (rubber(raw) < distance) raw++
  return raw + 8 + 2
}

const badge = () => document.querySelector('.m-ptr')!

describe('pull to refresh (phone)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('pulling far enough at the top and letting go refreshes, spins, then goes back', async () => {
    const onRefresh = vi.fn(() => Promise.resolve())
    render(<Page onRefresh={onRefresh} />)
    const main = screen.getByTestId('main')
    touch(main, 'touchstart', [{ x: 100, y: 100 }])
    touch(main, 'touchmove', [{ x: 100, y: 100 + fingerFor(PULL_READY) }])
    // 拉够了：变成「松手就刷新」
    expect(badge()).toHaveClass('is-ready')
    touch(main, 'touchend', [])
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(badge()).toHaveClass('is-refreshing')
    expect(screen.getByText('正在刷新')).toBeInTheDocument()
    // 最少转 0.4 秒，再弹回去
    await act(async () => {
      await vi.advanceTimersByTimeAsync(399)
    })
    expect(badge()).toHaveClass('is-refreshing')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(badge()).toHaveClass('is-idle')
  })

  it('a short pull springs back without refreshing', async () => {
    const onRefresh = vi.fn(() => Promise.resolve())
    render(<Page onRefresh={onRefresh} />)
    pull(screen.getByTestId('main'), 40)
    expect(onRefresh).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(badge()).toHaveClass('is-idle')
  })

  it('does nothing when the list is scrolled down, when swiping sideways, when cancelled, or while dragging a chat', () => {
    const onRefresh = vi.fn(() => Promise.resolve())
    render(<Page onRefresh={onRefresh} />)
    const main = screen.getByTestId('main')
    const far = fingerFor(PULL_READY) + 40

    main.scrollTop = 50
    pull(main, far)
    main.scrollTop = 0

    // 横着滑（比如看完的会话往旁边划）
    pull(main, 20, { dx: 120 })
    // 系统把手势收走了（来电之类）
    pull(main, far, { release: 'touchcancel' })

    // 长按拿起了一项在排顺序
    const dragging = document.createElement('li')
    dragging.className = 'is-dragging'
    document.body.append(dragging)
    pull(main, far)
    dragging.remove()

    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('is off on pages that do not have it', () => {
    const onRefresh = vi.fn(() => Promise.resolve())
    render(<Page onRefresh={onRefresh} enabled={false} />)
    pull(screen.getByTestId('main'), fingerFor(PULL_READY) + 40)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('a failed refresh still stops spinning', async () => {
    const onRefresh = vi.fn(() => Promise.reject(new Error('offline')))
    render(<Page onRefresh={onRefresh} />)
    pull(screen.getByTestId('main'), fingerFor(PULL_READY) + 20)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800)
    })
    expect(badge()).toHaveClass('is-idle')
  })

  it('pops a short sound when letting go to refresh, only if sounds are on and only for a real refresh', async () => {
    const play = vi.fn(() => Promise.resolve())
    const made: string[] = []
    vi.stubGlobal(
      'Audio',
      class {
        preload = ''
        currentTime = 0
        play = play
        constructor(url: string) {
          made.push(url)
        }
      },
    )
    try {
      const onRefresh = vi.fn(() => Promise.resolve())
      const { unmount } = render(<Page onRefresh={onRefresh} sound />)
      const main = screen.getByTestId('main')
      // 拉不够：不响
      pull(main, 40)
      expect(play).not.toHaveBeenCalled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300)
      })
      // 拉够松手：响一下
      pull(main, fingerFor(PULL_READY) + 20)
      expect(play).toHaveBeenCalledTimes(1)
      expect(made.every((url) => url === '/sounds/ui-refresh.wav')).toBe(true)
      unmount()

      // 消息提示音关了：不响
      await act(async () => {
        await vi.advanceTimersByTimeAsync(800)
      })
      render(<Page onRefresh={onRefresh} sound={false} />)
      pull(screen.getAllByTestId('main').at(-1)!, fingerFor(PULL_READY) + 20)
      expect(onRefresh).toHaveBeenCalledTimes(2)
      expect(play).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
