import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { copyImageFrom } from '../snip/imageClipboard'
import { stubViewport } from '../test/media'
import { filePicture } from './imageMenu'
import { MenuImage } from './MenuImage'

// 列表里的小图：鼠标右键能复制、下载原图，不会顺带把图点开；手指长按照旧是浏览器自己的

vi.mock('../snip/imageClipboard', () => ({ canCopyImage: vi.fn(() => true), copyImageFrom: vi.fn(async () => true) }))

describe('small picture with a right-click menu', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    stubViewport(false)
    vi.clearAllMocks()
  })
  afterEach(() => vi.unstubAllGlobals())

  function show(picture: Parameters<typeof MenuImage>[0]['picture'] = filePicture('p1')) {
    const outer = { click: vi.fn(), menu: vi.fn() }
    render(
      <button type="button" aria-label="打开" onClick={outer.click} onContextMenu={outer.menu}>
        <MenuImage picture={picture} src="/api/files/p1/thumbnail" />
      </button>,
    )
    return { outer, img: document.querySelector('img')! }
  }
  const rightClick = (el: Element, pointerType = 'mouse') => {
    fireEvent.pointerDown(el, { pointerType, button: 2 })
    return fireEvent.contextMenu(el, { clientX: 20, clientY: 20 })
  }

  it('copies the original, says so, and does not open the picture', async () => {
    const { outer, img } = show()
    expect(rightClick(img)).toBe(false)
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['复制图片', '下载'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: '复制图片' }))
    expect(copyImageFrom).toHaveBeenCalledWith('/api/files/p1')
    expect(await screen.findByText('图片已复制')).toBeInTheDocument()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(outer.click).not.toHaveBeenCalled()
  })

  it('downloads the original', () => {
    const hrefs: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      hrefs.push(this.getAttribute('href') ?? '')
    })
    const { img } = show()
    rightClick(img)
    fireEvent.click(screen.getByRole('menuitem', { name: '下载' }))
    expect(hrefs).toEqual(['/api/files/p1?download=true'])
    click.mockRestore()
  })

  it('a slow original says 正在复制… first', async () => {
    let finish: (ok: boolean) => void = () => {}
    vi.mocked(copyImageFrom).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const { img } = show()
    rightClick(img)
    fireEvent.click(screen.getByRole('menuitem', { name: '复制图片' }))
    expect(await screen.findByText('正在复制…')).toBeInTheDocument()
    finish(false)
    await waitFor(() => expect(screen.queryByText('正在复制…')).toBeNull())
    expect(screen.getByRole('status')).toHaveTextContent('没能复制图片')
  })

  it('a finger held down, or something that is not a picture, is left to the browser', () => {
    const { img } = show()
    expect(rightClick(img, 'touch')).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('no picture, no menu', () => {
    const { img } = show(null)
    expect(rightClick(img)).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
