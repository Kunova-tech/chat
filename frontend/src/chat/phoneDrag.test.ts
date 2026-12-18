import { describe, expect, it } from 'vitest'
import { withSlot, type PhoneDrag } from './phoneDrag'

const list = ['a', 'b', 'c'].map((id) => ({ id }))
const drag = (id: string, list: 'pinned' | 'rest', index: number): PhoneDrag => ({
  id,
  from: 'rest',
  to: { list, index },
  tile: false,
  slotHeight: 60,
  width: 300,
})
const draw = (d: PhoneDrag | null) => withSlot(list, d, 'rest', (x) => x.id, () => '_')

describe('withSlot', () => {
  it('不拖的时候原样画', () => {
    expect(draw(null)).toEqual(['a', 'b', 'c'])
  })

  it('空位插在去掉拿着的那一项以后的第几个；拿着的那一项留在原处（藏起来）', () => {
    expect(draw(drag('c', 'rest', 0))).toEqual(['_', 'a', 'b', 'c'])
    expect(draw(drag('a', 'rest', 1))).toEqual(['a', 'b', '_', 'c'])
    expect(draw(drag('a', 'rest', 2))).toEqual(['a', 'b', 'c', '_'])
  })

  it('从别的组拖来：空位可以在最后', () => {
    expect(draw(drag('x', 'rest', 3))).toEqual(['a', 'b', 'c', '_'])
  })

  it('落点在另一组：这一组没有空位', () => {
    expect(draw(drag('a', 'pinned', 0))).toEqual(['a', 'b', 'c'])
  })
})
