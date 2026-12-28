// 放好的框、箭头、文字再挪位置、改大小：点中了哪个、挪过去以后是什么样（纯函数，不碰 canvas）。
// 坐标和标注一样，全部是原图的像素坐标；tolerance 是手指、鼠标能差多远（屏幕上的距离换成原图像素）
import { viewMatrix } from './crop'
import { rectFrom, type Point, type Rect, type Shape } from './shapes'

/** 能挪的标注。画笔、马赛克是涂上去的，不挪 */
export type Movable = Extract<Shape, { kind: 'rect' | 'arrow' | 'text' }>
/** 一段字占多宽多高（原图像素），由 render.ts 的 textSize 量 */
export type Measure = (text: string, size: number) => { w: number; h: number }

export const isMovable = (shape: Shape | undefined): shape is Movable =>
  shape?.kind === 'rect' || shape?.kind === 'arrow' || shape?.kind === 'text'

/** 标注占的那一块。文字是在转过、翻过的图上写的，就往它写的那个方向伸 */
export function boundsOf(shape: Movable, measure: Measure): Rect {
  if (shape.kind !== 'text') return rectFrom(shape.from, shape.to)
  const { w, h } = measure(shape.text, shape.size)
  const [a, b, c, d] = shape.view ? viewMatrix(shape.view, 1, 1) : [1, 0, 0, 1]
  return rectFrom(shape.at, { x: shape.at.x + a * w + b * h, y: shape.at.y + c * w + d * h })
}

export function inside(p: Point, r: Rect, grow = 0): boolean {
  return p.x >= r.x - grow && p.x <= r.x + r.w + grow && p.y >= r.y - grow && p.y <= r.y + r.h + grow
}

/** 点到一条线段有多远 */
function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const long = dx * dx + dy * dy
  const k = long === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long))
  return Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy)
}

/** 点中了没有。方框只认四条边（框里面还要能接着画别的），箭头认那条线，文字认整块 */
function touches(shape: Movable, p: Point, tolerance: number, measure: Measure): boolean {
  if (shape.kind === 'text') return inside(p, boundsOf(shape, measure), tolerance / 2)
  const reach = tolerance + shape.width / 2
  if (shape.kind === 'arrow') return toSegment(p, shape.from, shape.to) <= reach
  const r = boundsOf(shape, measure)
  return inside(p, r, reach) && !(p.x > r.x + reach && p.x < r.x + r.w - reach && p.y > r.y + reach && p.y < r.y + r.h - reach)
}

/** 点中的是第几个标注，叠在一起时算最上面的；没点中是 null */
export function hitShape(shapes: Shape[], p: Point, tolerance: number, measure: Measure): number | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i]
    if (isMovable(shape) && touches(shape, p, tolerance, measure)) return i
  }
  return null
}

/** 选中以后能拖着改大小的点：方框四个角、箭头两头；文字没有 */
export function gripsOf(shape: Movable): Point[] {
  if (shape.kind === 'text') return []
  const { from, to } = shape
  return shape.kind === 'arrow' ? [from, to] : [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }]
}

/** 按在哪个改大小的点上。小框上每个点管的范围也小，中间留出来挪位置 */
export function hitGrip(shape: Movable, p: Point, tolerance: number): number | null {
  if (shape.kind === 'text') return null
  const { w, h } = rectFrom(shape.from, shape.to)
  const within = Math.min(tolerance, Math.hypot(w, h) / 4)
  const near = gripsOf(shape).map((g) => Math.hypot(g.x - p.x, g.y - p.y))
  const best = near.indexOf(Math.min(...near))
  return near[best] <= within ? best : null
}

const shift = (p: Point, dx: number, dy: number): Point => ({ x: p.x + dx, y: p.y + dy })

export function moveShape(shape: Movable, dx: number, dy: number): Movable {
  if (shape.kind === 'text') return { ...shape, at: shift(shape.at, dx, dy) }
  return { ...shape, from: shift(shape.from, dx, dy), to: shift(shape.to, dx, dy) }
}

/** 拖第几个改大小的点：对面的角（箭头是另一头）不动 */
export function stretchShape(shape: Movable, grip: number, dx: number, dy: number): Movable {
  if (shape.kind === 'text') return shape
  const grips = gripsOf(shape)
  const fixed = grips[(grip + grips.length / 2) % grips.length]
  const pulled = shift(grips[grip], dx, dy)
  // 箭头要分得清头尾；方框谁当起点都一样
  return shape.kind === 'arrow' && grip === 0 ? { ...shape, from: pulled, to: fixed } : { ...shape, from: fixed, to: pulled }
}
