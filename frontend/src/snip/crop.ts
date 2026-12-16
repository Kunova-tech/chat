// 裁剪、旋转、翻转的几何计算（纯函数，不碰 canvas）。
// 两种坐标：原图坐标（标注、Doc.crop 都按它存）和「摆好的图」坐标（按 View 转过、翻过以后屏幕上看到的样子）。
import type { Point, Rect, View } from './shapes'

/** 摆好以后图有多宽多高：转了 90° 或 270° 就宽高对调 */
export function viewSize(view: View, width: number, height: number) {
  return view.turn % 2 ? { width: height, height: width } : { width, height }
}

/** 原图上的点在摆好的图上在哪 */
export function toView(p: Point, view: View, width: number, height: number): Point {
  let { x, y } = p
  let w = width
  let h = height
  // 顺时针转 90°：(x, y) → (高 - y, x)，宽高对调
  for (let i = 0; i < view.turn; i++) {
    ;[x, y] = [h - y, x]
    ;[w, h] = [h, w]
  }
  return view.flip ? { x: w - x, y } : { x, y }
}

/** 摆好的图上的点在原图上在哪（toView 反过来） */
export function fromView(p: Point, view: View, width: number, height: number): Point {
  let { width: w, height: h } = viewSize(view, width, height)
  let x = view.flip ? w - p.x : p.x
  let y = p.y
  for (let i = 0; i < view.turn; i++) {
    ;[x, y] = [y, w - x]
    ;[w, h] = [h, w]
  }
  return { x, y }
}

/** 原图坐标 → 摆好的图坐标的变换矩阵（canvas 的 setTransform 用的六个数） */
export function viewMatrix(view: View, width: number, height: number): [number, number, number, number, number, number] {
  const o = toView({ x: 0, y: 0 }, view, width, height)
  const ex = toView({ x: 1, y: 0 }, view, width, height)
  const ey = toView({ x: 0, y: 1 }, view, width, height)
  return [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y]
}

const cornersToRect = (a: Point, b: Point): Rect =>
  ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })

/** 原图上的框在摆好的图上的样子（转 90° 的倍数，框还是横平竖直的） */
export function rectToView(r: Rect, view: View, width: number, height: number): Rect {
  return cornersToRect(toView({ x: r.x, y: r.y }, view, width, height), toView({ x: r.x + r.w, y: r.y + r.h }, view, width, height))
}

export function rectFromView(r: Rect, view: View, width: number, height: number): Rect {
  return cornersToRect(fromView({ x: r.x, y: r.y }, view, width, height), fromView({ x: r.x + r.w, y: r.y + r.h }, view, width, height))
}

/** 往左转 90°（像手机相册的旋转键）。翻过的图往左转，等于没翻时往右转 */
export function rotateLeft(view: View): View {
  return { turn: ((view.turn + (view.flip ? 1 : 3)) % 4) as View['turn'], flip: view.flip }
}

/** 左右翻（按现在看到的样子翻） */
export function flipView(view: View): View {
  return { turn: view.turn, flip: !view.flip }
}

/** 拖的是裁剪框的哪里：四个角、四条边，或者框里面（整个挪） */
export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

/**
 * 拖裁剪框：start 是按下时的框，(dx, dy) 是拖了多远，框不出图（width × height），不小于 min。
 * ratio（宽 ÷ 高）给了就锁住比例：拖角时以对角为准，拖边时以对边为准、另一边居中
 */
export function dragCrop(start: Rect, handle: Handle, dx: number, dy: number, width: number, height: number,
  ratio: number | null, min: number): Rect {
  if (handle === 'move') {
    return { ...start, x: clamp(start.x + dx, 0, width - start.w), y: clamp(start.y + dy, 0, height - start.h) }
  }
  const west = handle.includes('w')
  const east = handle.includes('e')
  const north = handle.includes('n')
  const south = handle.includes('s')
  let left = start.x
  let right = start.x + start.w
  let top = start.y
  let bottom = start.y + start.h
  if (west) left = clamp(left + dx, 0, right - min)
  if (east) right = clamp(right + dx, left + min, width)
  if (north) top = clamp(top + dy, 0, bottom - min)
  if (south) bottom = clamp(bottom + dy, top + min, height)
  if (!ratio) return { x: left, y: top, w: right - left, h: bottom - top }
  let w = right - left
  let h = bottom - top
  const horizontal = west || east
  const vertical = north || south
  if (horizontal && vertical) {
    // 拖角：哪边拉得多听哪边的
    if (h === 0 || w / h > ratio) h = w / ratio
    else w = h * ratio
  } else if (horizontal) h = w / ratio
  else w = h * ratio
  // 不动的那个点：对角、对边的中点
  const ax = west ? start.x + start.w : east ? start.x : start.x + start.w / 2
  const ay = north ? start.y + start.h : south ? start.y : start.y + start.h / 2
  const roomW = west ? ax : east ? width - ax : 2 * Math.min(ax, width - ax)
  const roomH = north ? ay : south ? height - ay : 2 * Math.min(ay, height - ay)
  const k = Math.min(1, w > 0 ? roomW / w : 1, h > 0 ? roomH / h : 1)
  w *= k
  h *= k
  return {
    x: west ? ax - w : east ? ax : ax - w / 2,
    y: north ? ay - h : south ? ay : ay - h / 2,
    w,
    h,
  }
}

/** 在空白处拉一个新框：从按下的点拉到现在的点，锁比例时照样锁 */
export function drawCrop(from: Point, to: Point, width: number, height: number, ratio: number | null): Rect {
  const handle = `${to.y < from.y ? 'n' : 's'}${to.x < from.x ? 'w' : 'e'}` as Handle
  return dragCrop({ x: from.x, y: from.y, w: 0, h: 0 }, handle, to.x - from.x, to.y - from.y, width, height, ratio, 0)
}

/** 选了一个比例：图里放得下的最大的框，尽量以原来的框的中心为中心 */
export function fitRatio(ratio: number, around: Rect, width: number, height: number): Rect {
  const w = width / height > ratio ? height * ratio : width
  const h = w / ratio
  const cx = around.x + around.w / 2
  const cy = around.y + around.h / 2
  return { x: clamp(cx - w / 2, 0, width - w), y: clamp(cy - h / 2, 0, height - h), w, h }
}

/** 裁剪时可选的比例：自由、原图的比例、常用的几种（宽:高） */
export const RATIOS = ['free', 'original', '1:1', '4:3', '3:4', '16:9', '9:16'] as const
export type Ratio = (typeof RATIOS)[number]

/** 比例换成数（宽 ÷ 高）；自由是 null。原图比例按摆好的图算 */
export function ratioValue(ratio: Ratio, width: number, height: number): number | null {
  if (ratio === 'free') return null
  if (ratio === 'original') return width / height
  const [w, h] = ratio.split(':').map(Number)
  return w / h
}

/** 图转了 90°，竖的比例跟着变横的（4:3 ↔ 3:4，16:9 ↔ 9:16） */
export function turnRatio(ratio: Ratio): Ratio {
  const swap: Partial<Record<Ratio, Ratio>> = { '4:3': '3:4', '3:4': '4:3', '16:9': '9:16', '9:16': '16:9' }
  return swap[ratio] ?? ratio
}
