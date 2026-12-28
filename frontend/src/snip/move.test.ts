import { describe, expect, it } from 'vitest'
import { boundsOf, hitGrip, hitShape, moveShape, stretchShape, type Movable } from './move'

const measure = () => ({ w: 100, h: 20 })
const box: Movable = { kind: 'rect', color: '#f00', width: 4, from: { x: 100, y: 100 }, to: { x: 300, y: 200 } }
const arrow: Movable = { kind: 'arrow', color: '#f00', width: 4, from: { x: 10, y: 10 }, to: { x: 110, y: 10 } }
const text: Movable = { kind: 'text', color: '#f00', size: 20, at: { x: 150, y: 140 }, text: 'hi' }

describe('moving what was drawn', () => {
  it('finds the topmost shape; a box only by its lines, never pen or mosaic', () => {
    const all = [box, arrow, text, { kind: 'mosaic' as const, width: 20, points: [{ x: 60, y: 10 }] }]
    expect(hitShape(all, { x: 200, y: 104 }, 8, measure)).toBe(0)
    expect(hitShape(all, { x: 280, y: 150 }, 8, measure)).toBeNull()
    expect(hitShape(all, { x: 60, y: 14 }, 8, measure)).toBe(1)
    expect(hitShape(all, { x: 200, y: 150 }, 8, measure)).toBe(2)
  })

  it('text written on a turned picture reaches the other way', () => {
    expect(boundsOf(text, measure)).toEqual({ x: 150, y: 140, w: 100, h: 20 })
    // 图顺时针转了 90° 时写的字：在原图上是往上伸 100、往右伸 20
    expect(boundsOf({ ...text, view: { turn: 1, flip: false } }, measure)).toEqual({ x: 150, y: 40, w: 20, h: 100 })
  })

  it('moves, and stretches with the opposite corner fixed', () => {
    expect(moveShape(text, 5, -5)).toMatchObject({ at: { x: 155, y: 135 } })
    expect(hitGrip(box, { x: 297, y: 104 }, 20)).toBe(1)
    expect(hitGrip(box, { x: 200, y: 150 }, 20)).toBeNull()
    expect(stretchShape(box, 1, 10, -10)).toMatchObject({ from: { x: 100, y: 200 }, to: { x: 310, y: 90 } })
    expect(stretchShape(arrow, 0, 5, 5)).toMatchObject({ from: { x: 15, y: 15 }, to: { x: 110, y: 10 } })
    expect(stretchShape(arrow, 1, 5, 5)).toMatchObject({ from: { x: 10, y: 10 }, to: { x: 115, y: 15 } })
  })
})
