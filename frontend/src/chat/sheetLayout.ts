// 表格怎么排（SheetGrid 用）：每一列从哪里开始、藏起来的行跳过、合并的格子占多大。不碰页面，好测
import type { SheetData } from '../api/sheets'

export const ROW_HEIGHT = 26
export const HEAD_WIDTH = 46
const DEFAULT_WIDTH = 72
/** 字少的表也画这么多空行、空列，看着是一张表 */
const MIN_ROWS = 40
const MIN_COLS = 12

/** 0 → A，25 → Z，26 → AA */
export function columnName(i: number): string {
  let name = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

export const cellName = (row: number, col: number) => `${columnName(col)}${row}`

/** 「B2」→ 第 2 行、第 1 列（列从 0 起）；写得不对是 null */
export function parseCell(name: string | undefined): { row: number; col: number } | null {
  const m = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(name ?? '')
  if (!m) return null
  return { row: Number(m[2]), col: [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 }
}

export interface SheetLayout {
  /** 看得见的行号，从上到下 */
  rows: number[]
  /** 行号 → 从上往下第几个 */
  rowAt: Map<number, number>
  /** left[i] 是第 i 列的左边；最后多一个，是整张表的宽 */
  left: number[]
  width: number
  height: number
  cells: Map<number, Map<number, [string, number]>>
  merges: SheetData['merges']
}

export function layoutSheet(sheet: SheetData): SheetLayout {
  const cells = new Map(sheet.rows.map((row) => [row.r, new Map(row.c.map(([col, text, style]) => [col, [text, style] as [string, number]]))]))
  let lastRow = MIN_ROWS
  let lastCol = MIN_COLS - 1
  for (const row of sheet.rows) {
    lastRow = Math.max(lastRow, row.r)
    for (const [col] of row.c) lastCol = Math.max(lastCol, col)
  }
  for (const [, , , col] of sheet.merges) lastCol = Math.max(lastCol, Math.min(col, 199))
  const hidden = new Set(sheet.hiddenRows)
  const rows: number[] = []
  const rowAt = new Map<number, number>()
  for (let r = 1; r <= lastRow; r++) {
    if (hidden.has(r)) continue
    rowAt.set(r, rows.length)
    rows.push(r)
  }
  const widths = new Map(sheet.cols.map((c) => [c.i, c.w]))
  const left = [0]
  for (let i = 0; i <= lastCol; i++) left.push(left[i] + (widths.get(i) ?? DEFAULT_WIDTH))
  return { rows, rowAt, left, width: left[lastCol + 1], height: rows.length * ROW_HEIGHT, cells, merges: sheet.merges }
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export const mergeOf = (layout: SheetLayout, row: number, col: number) =>
  layout.merges.find(([r1, c1, r2, c2]) => row >= r1 && row <= r2 && col >= c1 && col <= c2)

/** 这一格（合并的算整块）画在哪；整个被藏起来了是 null */
export function boxOf(layout: SheetLayout, row: number, col: number): Box | null {
  const [r1, c1, r2, c2] = mergeOf(layout, row, col) ?? [row, col, row, col]
  let top = -1
  let count = 0
  for (let r = r1; r <= Math.min(r2, layout.rows.at(-1) ?? 0); r++) {
    const at = layout.rowAt.get(r)
    if (at === undefined) continue
    if (top < 0) top = at
    count++
  }
  const from = layout.left[c1]
  const to = layout.left[Math.min(c2 + 1, layout.left.length - 1)]
  if (top < 0 || from === undefined || to <= from) return null
  return { left: from, top: top * ROW_HEIGHT, width: to - from, height: count * ROW_HEIGHT }
}

/** 点在内容的 (x, y) 上是哪一格：合并的给左上角那格。表格外面是 null */
export function cellAt(layout: SheetLayout, x: number, y: number): { row: number; col: number } | null {
  const row = layout.rows[Math.floor(y / ROW_HEIGHT)]
  if (row === undefined || x < 0 || x >= layout.width) return null
  const col = columnAt(layout, x)
  const merged = mergeOf(layout, row, col)
  return merged ? { row: merged[0], col: merged[1] } : { row, col }
}

export function columnAt(layout: SheetLayout, x: number): number {
  let col = 0
  while (col < layout.left.length - 2 && layout.left[col + 1] <= x) col++
  return col
}

/** 方向键：从这一格走一步，跳过藏起来的，合并的一步走过去。走不动了还是原来那格 */
export function stepCell(layout: SheetLayout, from: { row: number; col: number }, dx: number, dy: number) {
  const [r1, c1, r2, c2] = mergeOf(layout, from.row, from.col) ?? [from.row, from.col, from.row, from.col]
  let { row, col } = from
  if (dx) {
    col = dx > 0 ? c2 + 1 : c1 - 1
    while (col >= 0 && col < layout.left.length - 1 && layout.left[col + 1] === layout.left[col]) col += dx
  }
  if (dy) {
    row = dy > 0 ? r2 + 1 : r1 - 1
    while (row >= 1 && row <= (layout.rows.at(-1) ?? 0) && !layout.rowAt.has(row)) row += dy
  }
  if (col < 0 || col >= layout.left.length - 1 || !layout.rowAt.has(row)) return from
  const merged = mergeOf(layout, row, col)
  return merged ? { row: merged[0], col: merged[1] } : { row, col }
}
