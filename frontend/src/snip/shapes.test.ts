import { describe, expect, it } from 'vitest'
import { push, redo, start, undo } from './history'
import {
  addPoint, arrowHead, editedName, fitSize, isEditableImage, isMeaningful, normalizeCrop, outputType, rectFrom, strokeWidth,
  toImagePoint,
} from './shapes'

describe('image editor geometry', () => {
  it('turns a drag in any direction into a positive box', () => {
    expect(rectFrom({ x: 50, y: 40 }, { x: 10, y: 60 })).toEqual({ x: 10, y: 40, w: 40, h: 20 })
  })

  it('maps screen points to image pixels and keeps them inside the image', () => {
    const box = { x: 100, y: 50, w: 400, h: 300 } // 800×600 的图缩到一半显示
    expect(toImagePoint(300, 200, box, 800, 600)).toEqual({ x: 400, y: 300 })
    expect(toImagePoint(0, 1000, box, 800, 600)).toEqual({ x: 0, y: 600 })
  })

  it('rounds the crop into the image and drops crops that are too small or the whole image', () => {
    expect(normalizeCrop({ x: -5.5, y: 10.2, w: 100, h: 50.5 }, 800, 600)).toEqual({ x: 0, y: 10, w: 95, h: 51 })
    expect(normalizeCrop({ x: 10, y: 10, w: 5, h: 100 }, 800, 600)).toBeNull()
    expect(normalizeCrop({ x: -10, y: -10, w: 900, h: 900 }, 800, 600)).toBeNull()
  })

  it('makes lines thicker on images shown smaller, so they look the same on screen', () => {
    expect(strokeWidth('medium', 1, 'rect')).toBe(4)
    expect(strokeWidth('medium', 0.5, 'rect')).toBe(8)
    expect(strokeWidth('large', 1, 'mosaic')).toBeGreaterThan(strokeWidth('large', 1, 'pen'))
  })

  it('puts the arrow head at the tip, no longer than half the arrow', () => {
    const [left, right] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 4)
    expect(left.x).toBeLessThan(100)
    expect(left.x).toBeGreaterThanOrEqual(50)
    expect(left.y).toBeCloseTo(-right.y)
    const [short] = arrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 10)
    expect(short.x).toBeGreaterThanOrEqual(5 - 0.01)
  })

  it('ignores clicks that did not draw anything', () => {
    const from = { x: 10, y: 10 }
    expect(isMeaningful({ kind: 'rect', color: 'red', width: 2, from, to: { x: 11, y: 11 } })).toBe(false)
    expect(isMeaningful({ kind: 'arrow', color: 'red', width: 2, from, to: { x: 40, y: 10 } })).toBe(true)
    expect(isMeaningful({ kind: 'text', color: 'red', size: 20, at: from, text: '  ' })).toBe(false)
    expect(isMeaningful({ kind: 'pen', color: 'red', width: 2, points: [from] })).toBe(true)
  })

  it('skips pen points that are almost on top of the last one', () => {
    const one = addPoint([], { x: 0, y: 0 })
    expect(addPoint(one, { x: 1, y: 0 })).toBe(one)
    expect(addPoint(one, { x: 3, y: 0 })).toHaveLength(2)
  })

  it('shrinks huge images before editing', () => {
    expect(fitSize(8000, 3000)).toEqual({ width: 4096, height: 1536 })
    expect(fitSize(1920, 1080)).toEqual({ width: 1920, height: 1080 })
  })

  it('only edits still images, keeps photos as JPEG and the rest as PNG', () => {
    expect(isEditableImage('image/png')).toBe(true)
    expect(isEditableImage('image/gif')).toBe(false)
    expect(isEditableImage('image/svg+xml')).toBe(false)
    expect(outputType('image/jpeg')).toBe('image/jpeg')
    expect(outputType('image/webp')).toBe('image/png')
    expect(editedName('截图.webp', 'image/png')).toBe('截图.png')
    expect(editedName('photo.final.JPG', 'image/jpeg')).toBe('photo.final.jpg')
    expect(editedName('', 'image/png')).toBe('image.png')
  })
})

describe('undo history', () => {
  it('undoes and redoes, and a new step drops what could be redone', () => {
    let h = push(push(start(0), 1), 2)
    h = undo(undo(h))
    expect(h.present).toBe(0)
    expect(undo(h)).toBe(h)
    h = redo(h)
    expect(h.present).toBe(1)
    h = push(h, 5)
    expect(h.future).toEqual([])
    expect(redo(h)).toBe(h)
    expect(h.past).toEqual([0, 1])
  })
})
