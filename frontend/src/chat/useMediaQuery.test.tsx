import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubViewport } from '../test/media'

// 全屏前的样子记在模块里：每个测试用一份新的
let Shell: () => React.JSX.Element
beforeEach(async () => {
  vi.resetModules()
  const { MOBILE, useMediaQuery } = await import('./useMediaQuery')
  Shell = () => <p>{useMediaQuery(MOBILE) ? 'phone' : 'computer'}</p>
})

/** 模拟视频进出全屏（jsdom 没有全屏） */
function setFullscreen(element: Element | null) {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: element })
  document.dispatchEvent(new Event('fullscreenchange'))
}

afterEach(() => {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useMediaQuery', () => {
  it('follows the screen width', () => {
    const screenSize = stubViewport(true)
    render(<Shell />)
    expect(screen.getByText('phone')).toBeInTheDocument()
    act(() => screenSize.setMobile(false))
    expect(screen.getByText('computer')).toBeInTheDocument()
  })

  it('does not switch layouts while a video turned the phone sideways in full screen, nor while it turns back', () => {
    vi.useFakeTimers()
    const screenSize = stubViewport(true)
    render(<Shell />)
    act(() => setFullscreen(document.body))
    // 横拍的视频转了横屏：屏幕变宽了，界面不换（换了会把看视频的界面重建、退出全屏）
    act(() => screenSize.setMobile(false))
    expect(screen.getByText('phone')).toBeInTheDocument()
    // 退出全屏，屏幕转回来的这一会儿也不换
    act(() => setFullscreen(null))
    act(() => screenSize.setMobile(false))
    expect(screen.getByText('phone')).toBeInTheDocument()
    // 转回竖屏了：照旧是手机的样子
    act(() => screenSize.setMobile(true))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByText('phone')).toBeInTheDocument()
  })

  it('after full screen, a screen that really is wide again gets the computer layout', () => {
    vi.useFakeTimers()
    const screenSize = stubViewport(true)
    render(<Shell />)
    act(() => setFullscreen(document.body))
    act(() => setFullscreen(null))
    act(() => screenSize.setMobile(false))
    expect(screen.getByText('phone')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByText('computer')).toBeInTheDocument()
  })
})
