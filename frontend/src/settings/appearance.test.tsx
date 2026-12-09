import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { setAppearance } from '../lib/appearance'
import { AppearanceSettings } from './AppearanceSettings'

describe('外观设置', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => setAppearance({ font: 'normal', compact: false, glass: true, reduceMotion: false }))

  it('选字号、开关紧凑列表和毛玻璃：写在 <html> 上，存在这台设备上', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AppearanceSettings />
      </QueryClientProvider>,
    )
    const html = document.documentElement
    expect(html.dataset.font).toBe('normal')
    expect(html.hasAttribute('data-no-glass')).toBe(false)

    fireEvent.click(screen.getByLabelText('特大'))
    expect(html.dataset.font).toBe('xlarge')
    fireEvent.click(screen.getByLabelText('大'))
    expect(html.dataset.font).toBe('large')

    fireEvent.click(screen.getByRole('switch', { name: /紧凑列表/ }))
    expect(html.hasAttribute('data-compact')).toBe(true)

    fireEvent.click(screen.getByRole('switch', { name: /毛玻璃效果/ }))
    expect(html.hasAttribute('data-no-glass')).toBe(true)

    fireEvent.click(screen.getByRole('switch', { name: /减少动画/ }))
    expect(html.hasAttribute('data-reduce-motion')).toBe(true)

    expect(JSON.parse(localStorage.getItem('appearance') ?? '{}')).toEqual({
      font: 'large',
      compact: true,
      glass: false,
      reduceMotion: true,
    })
  })
})
