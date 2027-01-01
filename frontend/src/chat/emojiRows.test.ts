import { describe, expect, it } from 'vitest'
import { chunksAt, planChunks, type GridLayout } from './emojiRows'

const layout: GridLayout = { cols: 8, row: 40, heading: 30 }
const counts = [24, 400, 0, 301, 5]
const lists = counts.map((n, s) => Array.from({ length: n }, (_, i) => `${s}-${i}`))

describe('emoji chunks', () => {
  it('cuts every category into pieces without losing one, each where it would be if all were drawn', () => {
    const plan = planChunks(lists, layout)
    expect(plan.map((chunks) => chunks.flatMap((c) => c.list))).toEqual(lists)
    let top = 0
    plan.forEach((chunks, i) => {
      top += 30
      for (const c of chunks) {
        expect(c.top).toBe(top)
        top += c.height
      }
      expect(chunks.reduce((sum, c) => sum + c.height, 0)).toBe(Math.ceil(counts[i] / 8) * 40)
    })
    const ids = plan.flat().map((c) => c.id)
    expect(ids).toEqual(ids.map((_, i) => i))
  })

  it('draws everything on screen wherever it is scrolled, and only a small part when it opens', () => {
    const plan = planChunks(lists, layout)
    for (let scroll = 0; scroll < 3600; scroll += 7) {
      const drawn = chunksAt(plan, scroll, 320)
      for (const c of plan.flat()) if (c.top < scroll + 320 && c.top + c.height > scroll) expect(drawn).toContain(c.id)
    }
    const first = chunksAt(plan, 0, 320)
    expect(plan.flat().filter((c) => first.includes(c.id)).reduce((sum, c) => sum + c.list.length, 0)).toBeLessThan(130)
  })

  it('draws everything when it cannot measure', () => {
    expect(planChunks(lists, 'all').flat().map((c) => c.list.length)).toEqual([24, 400, 301, 5])
  })
})
