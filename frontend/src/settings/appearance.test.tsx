import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { setAppearance } from '../lib/appearance'
import { AppearanceSettings } from './AppearanceSettings'

describe('外观设置', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => setAppearance({ font: 15, compact: false, glass: true, reduceMotion: false }))

  it('拖字号、开关紧凑列表和毛玻璃：写在 <html> 上，存在这台设备上', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AppearanceSettings />
      </QueryClientProvider>,
    )
    const html = document.documentElement
    const slider = screen.getByRole('slider', { name: /字号/ })
    expect(slider).toHaveValue('15')
    expect(html.style.getPropertyValue('--text-md')).toBe('')
    expect(html.hasAttribute('data-no-glass')).toBe(false)

    // 拖到 18：整套文字变量按比例一起变，号码跟着显示
    fireEvent.change(slider, { target: { value: '18' } })
    expect(html.style.getPropertyValue('--text-md')).toBe('18px')
    expect(html.style.getPropertyValue('--text-xs')).toBe('14.5px')
    expect(document.querySelector('.font-slider-bubble')).toHaveTextContent('18')
    // 拖回标准就去掉，用 tokens.css 原来的值
    fireEvent.change(slider, { target: { value: '15' } })
    expect(html.style.getPropertyValue('--text-md')).toBe('')
    fireEvent.change(slider, { target: { value: '17' } })

    fireEvent.click(screen.getByRole('switch', { name: /紧凑列表/ }))
    expect(html.hasAttribute('data-compact')).toBe(true)

    fireEvent.click(screen.getByRole('switch', { name: /毛玻璃效果/ }))
    expect(html.hasAttribute('data-no-glass')).toBe(true)

    fireEvent.click(screen.getByRole('switch', { name: /减少动画/ }))
    expect(html.hasAttribute('data-reduce-motion')).toBe(true)

    expect(JSON.parse(localStorage.getItem('appearance') ?? '{}')).toEqual({
      font: 17,
      compact: true,
      glass: false,
      reduceMotion: true,
    })
  })
})
