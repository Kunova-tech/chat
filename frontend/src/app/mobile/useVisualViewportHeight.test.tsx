import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useVisualViewportHeight } from './useVisualViewportHeight'

// 假的 visualViewport：高度能改，但不发 resize（安卓 App 里键盘收起时就是这样）
function fakeViewport(height: number) {
  const v = Object.assign(new EventTarget(), { height, offsetTop: 0 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: v })
  return v
}

describe('键盘收起后外框的高度', () => {
  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined })
  })

  it('没收到 resize 也会在输入框失去焦点后重新量，外框回到整屏高', () => {
    vi.useFakeTimers()
    const v = fakeViewport(400)
    renderHook(() => useVisualViewportHeight())
    expect(document.documentElement.style.getPropertyValue('--vvh')).toBe('400px')
    // 点表情：键盘收起、输入框失去焦点，可见区域变回 800，但 visualViewport 不发事件
    v.height = 800
    document.dispatchEvent(new FocusEvent('focusout'))
    vi.advanceTimersByTime(800)
    expect(document.documentElement.style.getPropertyValue('--vvh')).toBe('800px')
  })
})
