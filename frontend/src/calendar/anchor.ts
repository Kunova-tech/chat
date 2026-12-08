// 贴着某个东西弹出的小窗（快速新建、事件详情）怎么摆

/** 被点的那个东西在屏幕上的位置（只留四条边，存下来之后它滚走了也不受影响） */
export interface AnchorRect {
  left: number
  top: number
  right: number
  bottom: number
}

export const rectOf = (el: Element): AnchorRect => {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

const MARGIN = 8

/** 放在它右边，右边放不下就放左边，再不行就贴着屏幕边；上下不超出屏幕 */
export function placeBeside(anchor: AnchorRect, width: number, height: number, gap = 8) {
  const w = window.innerWidth
  const h = window.innerHeight
  let left = anchor.right + gap
  if (left + width > w - MARGIN) left = anchor.left - gap - width
  left = Math.max(MARGIN, Math.min(left, w - width - MARGIN))
  const top = Math.max(MARGIN, Math.min(anchor.top, h - height - MARGIN))
  return { left, top }
}
