import { describe, expect, it } from 'vitest'
import type { SheetData } from '../api/sheets'
import { boxOf, cellAt, cellName, layoutSheet, parseCell, ROW_HEIGHT, stepCell } from './sheetLayout'

const sheet = (patch: Partial<SheetData> = {}): SheetData => ({
  name: '补货', cols: [{ i: 0, w: 100 }, { i: 1, w: 0 }, { i: 2, w: 50 }], rows: [{ r: 1, c: [[0, '品项', 0]] }],
  merges: [], hiddenRows: [], cut: false, ...patch,
})

describe('sheet layout', () => {
  it('names cells the way Excel does, both ways', () => {
    expect([cellName(1, 0), cellName(3, 25), cellName(3, 26), cellName(9, 701), cellName(9, 702)]).toEqual(['A1', 'Z3', 'AA3', 'ZZ9', 'AAA9'])
    expect(parseCell('AA3')).toEqual({ row: 3, col: 26 })
    expect(parseCell('b2')).toBeNull()
    expect(parseCell(undefined)).toBeNull()
  })

  it('skips hidden columns and rows when clicking and when walking with the arrow keys', () => {
    const l = layoutSheet(sheet({ hiddenRows: [2] }))
    expect(cellAt(l, 101, 5)).toEqual({ row: 1, col: 2 })
    expect(cellAt(l, 5, ROW_HEIGHT + 1)).toEqual({ row: 3, col: 0 })
    expect(stepCell(l, { row: 1, col: 0 }, 1, 0)).toEqual({ row: 1, col: 2 })
    expect(stepCell(l, { row: 1, col: 0 }, 0, 1)).toEqual({ row: 3, col: 0 })
    expect(stepCell(l, { row: 1, col: 0 }, -1, 0)).toEqual({ row: 1, col: 0 })
    expect(boxOf(l, 2, 0)).toBeNull()
  })

  it('a merged block is one cell: any part picks its top left, one step leaves it', () => {
    const l = layoutSheet(sheet({ merges: [[1, 0, 2, 2]] }))
    expect(cellAt(l, 120, ROW_HEIGHT + 2)).toEqual({ row: 1, col: 0 })
    expect(boxOf(l, 1, 0)).toEqual({ left: 0, top: 0, width: 150, height: 2 * ROW_HEIGHT })
    expect(stepCell(l, { row: 1, col: 0 }, 1, 0)).toEqual({ row: 1, col: 3 })
    expect(stepCell(l, { row: 1, col: 0 }, 0, 1)).toEqual({ row: 3, col: 0 })
  })
})
