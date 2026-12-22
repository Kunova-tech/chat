import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MarqueeName } from './MarqueeName'

// jsdom 不排版：自己给出名字和框的宽度
let textWidth = 0
let reduced = false
const animate = vi.fn<(frames: { transform: string }[]) => { cancel: () => void }>(() => ({ cancel: () => {} }))

beforeEach(() => {
  animate.mockClear()
  reduced = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduced-motion'), addEventListener: () => {}, removeEventListener: () => {},
  }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => textWidth)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

const show = (text: string) => render(<MarqueeName text={text} />).container.querySelector('.marquee-name')!

describe('MarqueeName', () => {
  it('stays still when the name fits', () => {
    textWidth = 90
    expect(show('王芳')).not.toHaveClass('is-running')
    expect(animate).not.toHaveBeenCalled()
  })

  it('slides to the end when the name is too long, with the text only once', () => {
    textWidth = 160
    const el = show('LEW ZHEN CHENG')
    expect(el).toHaveClass('is-running')
    expect(el).toHaveTextContent(/^LEW ZHEN CHENG$/)
    const frames = animate.mock.calls[0][0]
    // 多出来的 60px 加末尾的 14px
    expect(frames[2].transform).toBe('translateX(-74px)')
  })

  it('does not move when the system asks for less motion', () => {
    textWidth = 160
    reduced = true
    expect(show('LEW ZHEN CHENG')).not.toHaveClass('is-running')
    expect(animate).not.toHaveBeenCalled()
  })
})
