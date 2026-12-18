import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// 安卓 App 0.13.6：「啵」交给 App 放（跟着手机铃声、静音），网页自己不放
const playUiSound = vi.fn(() => Promise.resolve({ played: false }))
vi.mock('../../native/bridge', () => ({ native: { playUiSound, haptic: vi.fn(() => Promise.resolve()) } }))

const { PullToRefresh } = await import('./PullToRefresh')

function Page() {
  const main = useRef<HTMLElement>(null)
  return (
    <>
      <main ref={main} data-testid="main" />
      <PullToRefresh scroller={main} enabled sound onRefresh={() => Promise.resolve()} />
    </>
  )
}

function touch(el: Element, type: string, y?: number) {
  const e = new Event(type, { bubbles: true })
  Object.defineProperty(e, 'touches', { value: y === undefined ? [] : [{ clientX: 100, clientY: y }] })
  act(() => {
    el.dispatchEvent(e)
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('pull sound in the Android App', () => {
  it('asks the App to play it and does not play it in the page', () => {
    const webPlay = vi.fn(() => Promise.resolve())
    vi.stubGlobal(
      'Audio',
      class {
        play = webPlay
      },
    )
    render(<Page />)
    const main = screen.getByTestId('main')
    touch(main, 'touchstart', 100)
    for (let y = 120; y <= 400; y += 40) touch(main, 'touchmove', y)
    touch(main, 'touchend')
    expect(playUiSound).toHaveBeenCalledWith({ name: 'refresh' })
    expect(webPlay).not.toHaveBeenCalled()
  })
})
