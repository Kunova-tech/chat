import { describe, expect, it } from 'vitest'
import { shouldFill } from './videoFill'

describe('fill the phone screen', () => {
  const phone = 375 / 812
  it('fills when the video is shaped like the screen', () => {
    // 竖拍 9:16 竖着看、横拍 16:9 横着看：裁掉不到三成
    expect(shouldFill(9 / 16, phone)).toBe(true)
    expect(shouldFill(16 / 9, 812 / 375)).toBe(true)
  })
  it('keeps the whole picture when filling would cut too much', () => {
    // 横拍的竖着看只剩中间三分之一；方的、4:3 竖拍的也裁太多
    expect(shouldFill(16 / 9, phone)).toBe(false)
    expect(shouldFill(1, phone)).toBe(false)
    expect(shouldFill(3 / 4, phone)).toBe(false)
  })
  it('does not fill before the size is known', () => {
    expect(shouldFill(0, phone)).toBe(false)
    expect(shouldFill(9 / 16, 0)).toBe(false)
  })
})
