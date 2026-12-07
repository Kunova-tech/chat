/**
 * 触屏上长按一项、手指没动就松开：当作右键，要打开菜单。返回手指的位置；不是这种情况返回 null。
 * 鼠标要先移 5px 才算拖动、键盘拿起放下没有手指，这两种都不算（event 里没有 touches）。
 */
export function longPressPoint(
  event: Event | null | undefined,
  delta: { x: number; y: number },
  tolerance = 5,
): { x: number; y: number } | null {
  const touch = (event as TouchEvent | null | undefined)?.touches?.[0]
  if (!touch) return null
  if (Math.abs(delta.x) > tolerance || Math.abs(delta.y) > tolerance) return null
  return { x: touch.clientX, y: touch.clientY }
}
