/**
 * fixed 定位的下拉列表放在 <dialog> 里时用：弹窗有 transform、filter、backdrop-filter（毛玻璃）时，
 * fixed 不再按整个窗口算，而是按弹窗算，超出弹窗的部分也被切掉。
 * 这里找出这层弹窗，给出「列表的坐标从哪里算」和「能放到哪里为止」
 */

/** 让 fixed 定位改按它来算的那层弹窗；没有就是 null（按整个窗口） */
function framing(el: HTMLElement): HTMLElement | null {
  const dialog = el.closest('dialog')
  if (!dialog) return null
  const s = getComputedStyle(dialog)
  const makesFrame = [s.transform, s.filter, s.backdropFilter, s.getPropertyValue('-webkit-backdrop-filter')].some(
    (v) => v && v !== 'none',
  )
  return makesFrame ? dialog : null
}

export interface PopupFrame {
  /** 列表的 left / top 要减去的量（弹窗内容区左上角在窗口里的位置） */
  origin: { x: number; y: number }
  /** 能放列表的范围（窗口坐标）：弹窗看得见的那块，或者整个窗口 */
  top: number
  bottom: number
  left: number
  right: number
}

export function popupFrame(el: HTMLElement): PopupFrame {
  const frame = framing(el)
  if (!frame) return { origin: { x: 0, y: 0 }, top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
  const box = frame.getBoundingClientRect()
  const top = box.top + frame.clientTop
  const left = box.left + frame.clientLeft
  return {
    origin: { x: left - frame.scrollLeft, y: top - frame.scrollTop },
    top,
    bottom: top + frame.clientHeight,
    left,
    right: left + frame.clientWidth,
  }
}
