import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasEmojiImage } from './emojiImage'
import { EmojiText } from './EmojiImg'
import { forgetDevice } from './nativeEmoji'

// iPhone 上的表情用系统自带的；系统还没有的新表情照旧用图片
describe('emoji on an iPhone', () => {
  beforeEach(() => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')
    // 假的尺子：🫨 这台没有（量出来是另一种宽度）
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      measureText: (s: string) => ({ width: s === '🫨' ? 20 : 40 }),
    } as unknown as CanvasRenderingContext2D)
    forgetDevice()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    forgetDevice()
  })

  it('draws the system emoji as text, in a box the same size as the picture', () => {
    const { container } = render(<EmojiText text="好的👍谢谢❤️" />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelectorAll('.emoji.is-native')).toHaveLength(2)
    expect(container.textContent).toBe('好的👍谢谢❤️')
    expect(hasEmojiImage('好的👍')).toBe(false)
  })

  it('keeps our picture for an emoji this iPhone does not have yet', () => {
    const { container } = render(<EmojiText text="👍🫨" />)
    expect(container.querySelector('img')).toHaveAttribute('alt', '🫨')
    expect(container.querySelectorAll('.is-native')).toHaveLength(1)
    expect(hasEmojiImage('👍🫨')).toBe(true)
  })
})
