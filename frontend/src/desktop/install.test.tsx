import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { GetAppButton } from './DownloadButton'
import { setAppBadge } from './install'

/** 假装浏览器说「可以安装」：发一个带 prompt() 的 beforeinstallprompt 事件 */
function offerInstall() {
  const prompt = vi.fn(() => Promise.resolve())
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome: 'accepted' as const }),
  })
  act(() => {
    window.dispatchEvent(event)
  })
  return { prompt, event }
}

afterEach(() => {
  act(() => {
    window.dispatchEvent(new Event('appinstalled'))
  })
  vi.unstubAllGlobals()
})

describe('安装为应用', () => {
  it('浏览器不能安装、也没有安装包时什么都不显示', () => {
    const { container } = render(<GetAppButton />)
    expect(container).toBeEmptyDOMElement()
  })

  it('浏览器能安装时显示按钮，点了弹出浏览器的安装框，弹过一次按钮就收起', async () => {
    await i18n.changeLanguage('zh')
    render(<GetAppButton />)
    const { prompt, event } = offerInstall()
    // 不让浏览器自己弹横幅
    expect(event.defaultPrevented).toBe(true)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '安装 Chat 应用' }))
    })
    expect(prompt).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: '安装 Chat 应用' })).toBeNull()
  })

  it('装好以后按钮消失', async () => {
    await i18n.changeLanguage('zh')
    render(<GetAppButton />)
    offerInstall()
    expect(screen.getByRole('button', { name: '安装 Chat 应用' })).toBeInTheDocument()
    act(() => {
      window.dispatchEvent(new Event('appinstalled'))
    })
    expect(screen.queryByRole('button', { name: '安装 Chat 应用' })).toBeNull()
  })
})

describe('应用图标上的未读数', () => {
  it('有未读写数字，没有未读清掉；浏览器不支持时不报错', () => {
    const set = vi.fn(() => Promise.resolve())
    const clear = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, setAppBadge: set, clearAppBadge: clear })
    setAppBadge(3)
    setAppBadge(0)
    expect(set).toHaveBeenCalledWith(3)
    expect(clear).toHaveBeenCalledOnce()

    vi.stubGlobal('navigator', { userAgent: 'test' })
    expect(() => setAppBadge(2)).not.toThrow()
  })
})
