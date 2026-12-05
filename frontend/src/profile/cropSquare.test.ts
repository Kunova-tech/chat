import { describe, expect, it } from 'vitest'
import { clampOffset, minZoom, sourceRect } from './cropSquare'

const view = { size: 300 }
const wide = { width: 1000, height: 500 }

describe('cropSquare', () => {
  it('minZoom makes the short side fill the frame', () => {
    expect(minZoom(wide, 300)).toBeCloseTo(0.6)
    expect(minZoom({ width: 400, height: 1200 }, 300)).toBeCloseTo(0.75)
  })

  it('clampOffset pulls a dragged-out image back', () => {
    const zoom = minZoom(wide, 300)
    // 缩放后 600×300：左右最多各移 150，上下不能动
    expect(clampOffset(view, wide, zoom, { x: -1000, y: 40 })).toEqual({ x: -150, y: 0 })
    expect(clampOffset(view, wide, zoom, { x: 1000, y: -40 })).toEqual({ x: 150, y: 0 })
    expect(clampOffset(view, wide, zoom, { x: 20, y: 0 })).toEqual({ x: 20, y: 0 })
  })

  it('the right edge never enters the frame', () => {
    const zoom = 0.9
    const { x } = clampOffset(view, wide, zoom, { x: -9999, y: 0 })
    // 图片中心在框中心 + x，右边缘 = 150 + x + 宽的一半
    const rightEdge = view.size / 2 + x + (wide.width * zoom) / 2
    expect(rightEdge).toBeGreaterThanOrEqual(view.size)
    expect(rightEdge).toBeCloseTo(view.size)
  })

  it('sourceRect at minZoom and centred takes the middle 500×500', () => {
    const zoom = minZoom(wide, 300)
    const rect = sourceRect(view, wide, zoom, { x: 0, y: 0 })
    expect(rect.sx).toBeCloseTo(250)
    expect(rect.sy).toBeCloseTo(0)
    expect(rect.sSize).toBeCloseTo(500)
  })

  it('sourceRect follows the drag', () => {
    const zoom = minZoom(wide, 300)
    // 图片往右拖到底，框里看到的是原图最左边
    expect(sourceRect(view, wide, zoom, { x: 150, y: 0 }).sx).toBeCloseTo(0)
    // 放大一倍，框里只剩原图中间 250×250
    const rect = sourceRect(view, wide, zoom * 2, { x: 0, y: 0 })
    expect(rect.sSize).toBeCloseTo(250)
    expect(rect.sx).toBeCloseTo(375)
    expect(rect.sy).toBeCloseTo(125)
  })
})
