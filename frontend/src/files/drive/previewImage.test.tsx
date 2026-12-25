import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriveItem } from '../../api/drive'
import { PreviewImage } from './DrivePreview'

/** 记下页面里 new Image() 预先下载的地址，测试里手动「下载完」 */
class FakeImage {
  static made: FakeImage[] = []
  onload: (() => void) | null = null
  src = ''
  constructor() {
    FakeImage.made.push(this)
  }
}
const finish = (src: string) => act(() => {
  FakeImage.made.filter((i) => i.src === src).forEach((i) => i.onload?.())
})

const photo = {
  id: 'p1', name: '现场.jpg', folder: false, mimeType: 'image/jpeg', size: 8_000_000, image: true, thumbnail: true,
  width: 4000, height: 3000,
} as DriveItem

describe('drive preview image', () => {
  beforeEach(() => {
    FakeImage.made = []
    vi.stubGlobal('Image', FakeImage)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows the list thumbnail at full size until the original is in, then swaps it in', () => {
    render(<PreviewImage src="/api/drive/items/p1/content" download="/api/drive/items/p1/content?download=true" alt="现场.jpg" placeholder={photo} />)
    const img = screen.getByRole('img', { name: '现场.jpg' })
    expect(img).toHaveAttribute('src', '/api/drive/items/p1/thumbnail')
    expect(img).toHaveClass('is-placeholder')
    expect(img.style.getPropertyValue('--w')).toBe('4000px')

    finish('/api/drive/items/p1/content')
    expect(img).toHaveAttribute('src', '/api/drive/items/p1/content')
    expect(img).not.toHaveClass('is-placeholder')
  })

  it('an old version or a picture without a thumbnail loads straight away', () => {
    render(<PreviewImage src="/api/drive/items/p1/versions/v1/content" download="/api/drive/items/p1/versions/v1/content?download=true" alt="旧版" placeholder={null} />)
    expect(screen.getByRole('img', { name: '旧版' })).toHaveAttribute('src', '/api/drive/items/p1/versions/v1/content')
  })
})
