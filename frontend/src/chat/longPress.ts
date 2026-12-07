/**
 * 触屏上长按一项、手指一直没动就松开：当作右键，要打开菜单。返回手指的位置；不是这种情况返回 null。
 * maxMove 是整个手势里手指离开起点最远的距离（不是松手时的位置：拖出去又拖回来也算动过）。
 * 鼠标要先移 5px 才算拖动、键盘拿起放下没有手指，这两种都不算（event 里没有 touches）。
 */
export function longPressPoint(
  event: Event | null | undefined,
  maxMove: { x: number; y: number },
  tolerance = 5,
): { x: number; y: number } | null {
  const touch = (event as TouchEvent | null | undefined)?.touches?.[0]
  if (!touch) return null
  if (maxMove.x > tolerance || maxMove.y > tolerance) return null
  return { x: touch.clientX, y: touch.clientY }
}
