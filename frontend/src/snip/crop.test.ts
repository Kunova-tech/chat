import { describe, expect, it } from 'vitest'
import {
  dragCrop, drawCrop, fitRatio, flipView, fromView, ratioValue, rectFromView, rectToView, rotateLeft, toView, turnRatio, viewMatrix,
  viewSize,
} from './crop'
import type { View } from './shapes'

const views: View[] = [0, 1, 2, 3].flatMap((turn) => [false, true].map((flip) => ({ turn: turn as View['turn'], flip })))

describe('turning and flipping', () => {
  it('a quarter turn clockwise puts the top-left corner at the top right', () => {
    const v: View = { turn: 1, flip: false }
    expect(viewSize(v, 800, 600)).toEqual({ width: 600, height: 800 })
    expect(toView({ x: 0, y: 0 }, v, 800, 600)).toEqual({ x: 600, y: 0 })
    expect(toView({ x: 800, y: 0 }, v, 800, 600)).toEqual({ x: 600, y: 800 })
  })

  it('fromView undoes toView, and the matrix says the same thing', () => {
    const p = { x: 123, y: 45 }
    for (const v of views) {
      const q = toView(p, v, 800, 600)
      expect(fromView(q, v, 800, 600)).toEqual(p)
      const [a, b, c, d, e, f] = viewMatrix(v, 800, 600)
      expect({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f }).toEqual(q)
    }
  })

  it('rectangles survive the round trip', () => {
    const r = { x: 10, y: 20, w: 300, h: 100 }
    for (const v of views) expect(rectFromView(rectToView(r, v, 800, 600), v, 800, 600)).toEqual(r)
  })

  it('rotating left four times, or flipping twice, gets back to the start', () => {
    for (const v of views) {
      expect(rotateLeft(rotateLeft(rotateLeft(rotateLeft(v))))).toEqual(v)
      expect(flipView(flipView(v))).toEqual(v)
    }
  })

  it('rotating left moves what you see a quarter turn counter-clockwise, flipped or not', () => {
    for (const v of views) {
      const before = toView({ x: 0, y: 0 }, v, 800, 600)
      const size = viewSize(v, 800, 600)
      // 往左转：看到的 (x, y) 跑到 (y, 宽 - x)
      expect(toView({ x: 0, y: 0 }, rotateLeft(v), 800, 600)).toEqual({ x: before.y, y: size.width - before.x })
    }
  })
})

describe('dragging the crop frame', () => {
  const start = { x: 100, y: 100, w: 200, h: 100 }

  it('moves the whole frame but keeps it inside the image', () => {
    expect(dragCrop(start, 'move', 50, -20, 800, 600, null, 10)).toEqual({ x: 150, y: 80, w: 200, h: 100 })
    expect(dragCrop(start, 'move', 1000, 1000, 800, 600, null, 10)).toEqual({ x: 600, y: 500, w: 200, h: 100 })
  })

  it('drags a corner freely, stopping at the image edge and the smallest size', () => {
    expect(dragCrop(start, 'se', 30, 40, 800, 600, null, 10)).toEqual({ x: 100, y: 100, w: 230, h: 140 })
    expect(dragCrop(start, 'nw', -500, -500, 800, 600, null, 10)).toEqual({ x: 0, y: 0, w: 300, h: 200 })
    expect(dragCrop(start, 'e', -500, 0, 800, 600, null, 10)).toEqual({ x: 100, y: 100, w: 10, h: 100 })
  })

  it('keeps the ratio when one is picked', () => {
    const r = dragCrop(start, 'se', 100, 0, 800, 600, 1, 10)
    expect(r).toEqual({ x: 100, y: 100, w: 300, h: 300 })
    // 拖右边：高跟着变，上下居中
    const e = dragCrop({ x: 100, y: 100, w: 100, h: 100 }, 'e', 100, 0, 800, 600, 1, 10)
    expect(e).toEqual({ x: 100, y: 50, w: 200, h: 200 })
    // 放不下就缩到放得下，比例不变
    const big = dragCrop(start, 'se', 2000, 0, 800, 600, 2, 10)
    expect(big.w / big.h).toBeCloseTo(2)
    expect(big.x + big.w).toBeLessThanOrEqual(800)
  })

  it('draws a new frame in any direction', () => {
    expect(drawCrop({ x: 300, y: 300 }, { x: 100, y: 200 }, 800, 600, null)).toEqual({ x: 100, y: 200, w: 200, h: 100 })
    const square = drawCrop({ x: 100, y: 100 }, { x: 300, y: 150 }, 800, 600, 1)
    expect(square).toEqual({ x: 100, y: 100, w: 200, h: 200 })
  })
})

describe('ratios', () => {
  it('fits the biggest frame of that ratio, centred where the old frame was', () => {
    expect(fitRatio(1, { x: 0, y: 0, w: 800, h: 600 }, 800, 600)).toEqual({ x: 100, y: 0, w: 600, h: 600 })
    expect(fitRatio(16 / 9, { x: 0, y: 500, w: 100, h: 100 }, 800, 600)).toEqual({ x: 0, y: 150, w: 800, h: 450 })
  })

  it('turns names into numbers and swaps portrait and landscape on a quarter turn', () => {
    expect(ratioValue('free', 800, 600)).toBeNull()
    expect(ratioValue('original', 800, 600)).toBeCloseTo(4 / 3)
    expect(ratioValue('16:9', 800, 600)).toBeCloseTo(16 / 9)
    expect(turnRatio('4:3')).toBe('3:4')
    expect(turnRatio('1:1')).toBe('1:1')
  })
})
