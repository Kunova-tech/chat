import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { setAppearance } from '../lib/appearance'
import { setAskShot } from '../lib/askShot'
import { applyWallpaper } from '../lib/wallpaper'
import { AppearanceSettings } from './AppearanceSettings'
import { shrink } from './wallpaperImage'

// jsdom 没有画布：缩小图片这一步换成假的
vi.mock('./wallpaperImage', async (load) => ({ ...(await load<typeof import('./wallpaperImage')>()), shrink: vi.fn() }))

describe('外观设置', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  afterEach(() => {
    setAppearance({ font: 15, compact: false, glass: true, reduceMotion: false })
    setAskShot(true)
    Reflect.deleteProperty(navigator, 'clipboard')
  })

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

  const show = () => render(
    <QueryClientProvider client={new QueryClient()}>
      <AppearanceSettings />
    </QueryClientProvider>,
  )

  it('聊天背景：默认办公涂鸦，点一套马上换，存到账号里', async () => {
    const sent = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
    try {
      show()
      const group = within(screen.getByRole('radiogroup', { name: '聊天背景' }))
      expect(group.getAllByRole('radio')).toHaveLength(3)
      expect(group.getByRole('radio', { name: '办公涂鸦' })).toBeChecked()

      fireEvent.click(group.getByRole('radio', { name: '星空' }))
      expect(group.getByRole('radio', { name: '星空' })).toBeChecked()
      await waitFor(() => expect(sent.mock.calls.map(([, init]) => init?.body)).toContain('{"wallpaper":"stars"}'))
    } finally {
      sent.mockRestore()
      act(() => applyWallpaper(null))
    }
  })

  it('聊天背景：上传自己的图片就用上，能删；不是图片、打不开的说清楚', async () => {
    const url = '/api/me/wallpaper/0a1b2c3d4e'
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    const sent = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) =>
      reply(init?.method === 'DELETE' ? { wallpaper: null, wallpaperUrl: null } : { wallpaper: 'photo', wallpaperUrl: url }))
    try {
      show()
      const group = within(screen.getByRole('radiogroup', { name: '聊天背景' }))
      const input = screen.getByLabelText('上传图片', { selector: 'input' })
      const pick = (type: string) => fireEvent.change(input, { target: { files: [new File(['x'], 'a', { type })] } })
      expect(group.getByRole('button', { name: '上传图片' })).toBeEnabled()

      pick('text/plain')
      expect(screen.getByRole('alert')).toHaveTextContent('只能选 JPG、PNG 或 WebP 图片')
      vi.mocked(shrink).mockRejectedValueOnce(new Error('broken'))
      pick('image/png')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('这张图片打不开'))
      expect(sent.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

      vi.mocked(shrink).mockResolvedValueOnce(new Blob(['jpeg'], { type: 'image/jpeg' }))
      pick('image/png')
      await waitFor(() => expect(group.getByRole('radio', { name: '我的图片' })).toBeChecked())
      expect(screen.getByRole('alert')).toBeEmptyDOMElement()
      expect(group.queryByRole('button', { name: '上传图片' })).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: '删除图片' }))
      await waitFor(() => expect(group.getByRole('radio', { name: '办公涂鸦' })).toBeChecked())
      expect(group.queryByRole('radio', { name: '我的图片' })).toBeNull()
    } finally {
      sent.mockRestore()
      act(() => applyWallpaper(null, null))
    }
  })

  it('截图后问我要不要发：默认开，关掉只存在这台设备上', () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: Object.assign(new EventTarget(), { onclipboardchange: null, read: async () => [] }),
    })
    show()
    const ask = screen.getByRole('switch', { name: /截图后问我要不要发/ })
    expect(ask).toBeChecked()
    expect(ask).toHaveAccessibleDescription('图只在这台设备上看，点了才放进输入框，不会自动发')
    // 在「显示」那张卡片的最后
    expect(screen.getAllByRole('switch').at(-1)).toBe(ask)
    fireEvent.click(ask)
    expect(ask).not.toBeChecked()
    expect(localStorage.getItem('chat:ask-shot')).toBe('off')

    // 在另一个标签页里打开、关掉：这一页马上跟着
    const elsewhere = (value: string) => act(() => {
      localStorage.setItem('chat:ask-shot', value)
      window.dispatchEvent(new StorageEvent('storage', { key: 'chat:ask-shot', newValue: value }))
    })
    elsewhere('on')
    expect(ask).toBeChecked()
    elsewhere('off')
    expect(ask).not.toBeChecked()
  })

  it('这台设备做不到（浏览器不通知剪贴板变了）：没有这一项', () => {
    show()
    expect(screen.queryByRole('switch', { name: /截图后问我要不要发/ })).toBeNull()
  })
})
