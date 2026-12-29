import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SheetData, SheetStyle } from '../api/sheets'
import { usePinchZoom } from '../files/drive/usePinchZoom'
import {
  boxOf, cellAt, cellName, columnAt, columnName, HEAD_WIDTH, layoutSheet, mergeOf, ROW_HEIGHT, stepCell, type Box,
} from './sheetLayout'

export interface PickedCell {
  row: number
  col: number
}

const LIMITS: [number, number] = [0.5, 3]
/** 屏幕外面多画几行，滚起来不露白 */
const SPARE_ROWS = 8
const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/**
 * 一张工作表：列标、行号一直看得见，点一格选中，方向键走。只画屏幕上看得到的那些格子，几千行也不卡。
 * 行高都一样，格子里换行的字在这里排成一行，全文在上面那一条里看
 */
export function SheetGrid({ sheet, styles, picked, onPick, jump }: {
  sheet: SheetData
  styles: SheetStyle[]
  picked: PickedCell
  onPick: (cell: PickedCell) => void
  /** 变了就把选中的那格滚到中间 */
  jump: number
}) {
  const { t } = useTranslation()
  const layout = useMemo(() => layoutSheet(sheet), [sheet])
  const scroller = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [view, setView] = useState({ left: 0, top: 0, width: 1000, height: 800 })
  usePinchZoom(scroller, true, zoom, LIMITS, setZoom)

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let frame = 0
    const read = () => {
      frame = 0
      setView({ left: el.scrollLeft, top: el.scrollTop, width: el.clientWidth || 1000, height: el.clientHeight || 800 })
    }
    const later = () => {
      frame ||= requestAnimationFrame(read)
    }
    read()
    el.addEventListener('scroll', later, { passive: true })
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later)
    watch?.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll', later)
      watch?.disconnect()
    }
  }, [])

  const selected = boxOf(layout, picked.row, picked.col)
  /** 选中的那格不在屏幕上就滚过去；middle：滚到中间 */
  const reveal = (box: Box | null, middle: boolean) => {
    const el = scroller.current
    if (!el || !box) return
    const seenW = el.clientWidth / zoom - HEAD_WIDTH
    const seenH = el.clientHeight / zoom - ROW_HEIGHT
    const along = (now: number, start: number, size: number, seen: number) => {
      const inside = start >= now && start + size <= now + seen
      if (inside) return now
      if (middle) return Math.max(0, start - Math.max(0, (seen - size) / 2))
      return start < now ? start : Math.min(start, start + size - seen)
    }
    el.scrollLeft = along(el.scrollLeft / zoom, box.left, box.width, seenW) * zoom
    el.scrollTop = along(el.scrollTop / zoom, box.top, box.height, seenH) * zoom
  }
  const revealPicked = useRef(() => {})
  useEffect(() => {
    revealPicked.current = () => reveal(selected, true)
  })
  useEffect(() => revealPicked.current(), [jump, sheet])

  const onKeyDown = (e: KeyboardEvent) => {
    const step = STEPS[e.key]
    if (!step || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    const next = stepCell(layout, picked, ...step)
    onPick(next)
    reveal(boxOf(layout, next.row, next.col), false)
  }
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const cell = cellAt(layout, (e.clientX - box.left) / zoom, (e.clientY - box.top) / zoom)
    if (cell) onPick(cell)
  }

  const firstRow = Math.max(0, Math.floor(view.top / zoom / ROW_HEIGHT) - SPARE_ROWS)
  const lastRow = Math.min(layout.rows.length, Math.ceil((view.top + view.height) / zoom / ROW_HEIGHT) + SPARE_ROWS)
  // 左边多画几列：长的字会伸到右边的空格子里
  const firstCol = Math.max(0, columnAt(layout, view.left / zoom) - 3)
  const lastCol = columnAt(layout, (view.left + view.width) / zoom)
  const rows = layout.rows.slice(firstRow, lastRow)
  const cols = Array.from({ length: lastCol - firstCol + 1 }, (_, i) => firstCol + i).filter((c) => layout.left[c + 1] > layout.left[c])

  const cell = (row: number, col: number, box: Box, merged: boolean) => {
    const found = layout.cells.get(row)?.get(col)
    if (!found && !merged) return null
    const [text, styleAt] = found ?? ['', -1]
    const style = styles[styleAt]
    // 靠左的字太长时像 Excel 一样伸到右边空着的格子里（有字的格子画在后面，盖住它）
    const spills = !merged && (style?.al ?? 'left') === 'left' && text !== ''
    return (
      <span key={`${row}:${col}`} className={`sheet-cell${merged ? ' is-merged' : ''}${spills ? ' is-spilling' : ''}${style?.bg ? ' has-fill' : ''}`}
        style={{ ...box, color: style?.fg, background: style?.bg, fontWeight: style?.b ? 700 : undefined, justifyContent: style?.al === 'right' ? 'flex-end' : style?.al }}>
        <span>{text}</span>
      </span>
    )
  }
  const mergesHere = layout.merges.filter(([r1, c1, r2, c2]) =>
    c1 <= lastCol && c2 >= firstCol && r1 <= (rows.at(-1) ?? 0) && r2 >= (rows[0] ?? 0))
  const inMerge = (row: number, col: number) => mergesHere.length > 0 && !!mergeOf(layout, row, col)

  return (
    <div className="sheet-scroll" ref={scroller} tabIndex={0} role="group" aria-label={t('openFile.sheetLabel', { name: sheet.name })} onKeyDown={onKeyDown}>
      <div>
        <div className="sheet-canvas" style={{ width: layout.width + HEAD_WIDTH, height: layout.height + ROW_HEIGHT, zoom }}>
          <div className="sheet-cols" style={{ height: ROW_HEIGHT }} aria-hidden="true">
            <span className="sheet-corner" style={{ width: HEAD_WIDTH }} />
            {cols.map((c) => (
              <span key={c} className={`sheet-head${c === picked.col ? ' is-hit' : ''}`}
                style={{ left: HEAD_WIDTH + layout.left[c], width: layout.left[c + 1] - layout.left[c], height: ROW_HEIGHT }}>
                {columnName(c)}
              </span>
            ))}
          </div>
          <div className="sheet-rows" style={{ width: HEAD_WIDTH, height: layout.height }} aria-hidden="true">
            {rows.map((r, i) => (
              <span key={r} className={`sheet-head${r === picked.row ? ' is-hit' : ''}`}
                style={{ top: (firstRow + i) * ROW_HEIGHT, width: HEAD_WIDTH, height: ROW_HEIGHT }}>
                {r}
              </span>
            ))}
          </div>
          <div className="sheet-cells" style={{ left: HEAD_WIDTH, top: ROW_HEIGHT, width: layout.width, height: layout.height }} onClick={onClick}>
            {rows.map((r, i) => <i key={`r${r}`} className="sheet-line" style={{ top: (firstRow + i + 1) * ROW_HEIGHT - 1, left: 0, width: '100%', height: 1 }} />)}
            {cols.map((c) => <i key={`c${c}`} className="sheet-line" style={{ left: layout.left[c + 1] - 1, top: 0, height: '100%', width: 1 }} />)}
            {rows.flatMap((r, i) => cols.map((c) => inMerge(r, c) ? null
              : cell(r, c, { left: layout.left[c], top: (firstRow + i) * ROW_HEIGHT, width: layout.left[c + 1] - layout.left[c], height: ROW_HEIGHT }, false)))}
            {mergesHere.map(([r, c]) => {
              const box = boxOf(layout, r, c)
              return box && cell(r, c, box, true)
            })}
            {selected && <span className="sheet-picked" style={{ ...selected }} />}
          </div>
        </div>
      </div>
      <span className="visually-hidden" aria-live="polite">
        {cellName(picked.row, picked.col)} {layout.cells.get(picked.row)?.get(picked.col)?.[0] ?? ''}
      </span>
    </div>
  )
}
