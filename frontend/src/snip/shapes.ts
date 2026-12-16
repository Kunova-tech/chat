// 图片标注编辑器的数据：一张图上画了哪些东西、裁到哪里。坐标全部是原图的像素坐标，和屏幕上显示多大无关。
// 这里只有纯函数（不碰 canvas），画图在 render.ts。

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type Tool = 'crop' | 'rect' | 'arrow' | 'pen' | 'text' | 'mosaic'

/** 标注一种一种列出来；width 是线宽（原图像素），文字用 size 当字号 */
export type Shape =
  | { kind: 'rect'; color: string; width: number; from: Point; to: Point }
  | { kind: 'arrow'; color: string; width: number; from: Point; to: Point }
  | { kind: 'pen'; color: string; width: number; points: Point[] }
  | { kind: 'mosaic'; width: number; points: Point[] }
  | { kind: 'text'; color: string; size: number; at: Point; text: string; view?: View }

/**
 * 图转了几下、翻没翻：turn 是顺时针转了几个 90°，flip 是转完以后再左右翻。
 * 标注都按原图坐标存，只在显示和导出时转；文字记下写的时候图是怎么摆的（view），画的时候反着转回来，看起来永远是正的
 */
export interface View {
  turn: 0 | 1 | 2 | 3
  flip: boolean
}

export interface Doc extends View {
  /** 裁剪框（原图坐标）；null 是整张图 */
  crop: Rect | null
  shapes: Shape[]
}

export const EMPTY_DOC: Doc = { crop: null, shapes: [], turn: 0, flip: false }

/** 可选的颜色：红、黄、绿、蓝、白、黑（和微信差不多，红色最常用放第一个） */
export const COLORS = ['#f2384a', '#ffc53d', '#30a46c', '#3e8ef7', '#ffffff', '#1c2024'] as const

/** 三档粗细 */
export const SIZES = ['small', 'medium', 'large'] as const
export type Size = (typeof SIZES)[number]

/**
 * 某一档粗细在原图上是多少像素。按「屏幕上看起来多粗」算：图显示得越小（scale 越小），原图上的线越粗，
 * 这样一张 4K 截图和一张小图，画出来在屏幕上一样醒目
 */
export function strokeWidth(size: Size, scale: number, tool: Tool): number {
  const screen = tool === 'mosaic' ? { small: 14, medium: 24, large: 38 }[size] : { small: 2, medium: 4, large: 7 }[size]
  return Math.max(1, Math.round(screen / Math.max(scale, 0.05)))
}

/** 文字的字号（原图像素），同样按屏幕上的大小换算 */
export function fontSize(size: Size, scale: number): number {
  const screen = { small: 16, medium: 22, large: 32 }[size]
  return Math.max(8, Math.round(screen / Math.max(scale, 0.05)))
}

/** 两个点拉出来的框，宽高变成正数 */
export function rectFrom(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

/** 点限制在图里面 */
export function clampPoint(p: Point, width: number, height: number): Point {
  return { x: Math.min(Math.max(p.x, 0), width), y: Math.min(Math.max(p.y, 0), height) }
}

/** 裁剪框取整、放进图里；太小（不到 8 像素）当没裁 */
export function normalizeCrop(r: Rect, width: number, height: number): Rect | null {
  const x = Math.max(0, Math.floor(r.x))
  const y = Math.max(0, Math.floor(r.y))
  const w = Math.min(width, Math.ceil(r.x + r.w)) - x
  const h = Math.min(height, Math.ceil(r.y + r.h)) - y
  if (w < 8 || h < 8) return null
  if (x === 0 && y === 0 && w === width && h === height) return null
  return { x, y, w, h }
}

/** 屏幕上的点（clientX/Y）换成原图坐标。box 是画布在屏幕上的位置和大小 */
export function toImagePoint(clientX: number, clientY: number, box: Rect, width: number, height: number): Point {
  const sx = box.w > 0 ? width / box.w : 1
  const sy = box.h > 0 ? height / box.h : 1
  return clampPoint({ x: (clientX - box.x) * sx, y: (clientY - box.y) * sy }, width, height)
}

/** 箭头头部两个角的位置：从 to 往回、左右各偏一点。头的大小跟线宽走，但不超过箭头长度的一半 */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const head = Math.min(Math.max(width * 4, 10), length / 2)
  const spread = Math.PI / 7
  return [
    { x: to.x - head * Math.cos(angle - spread), y: to.y - head * Math.sin(angle - spread) },
    { x: to.x - head * Math.cos(angle + spread), y: to.y - head * Math.sin(angle + spread) },
  ]
}

/** 拖得太短（手抖点了一下）的框、箭头不要 */
export function isMeaningful(shape: Shape): boolean {
  switch (shape.kind) {
    case 'rect':
    case 'arrow':
      return Math.hypot(shape.to.x - shape.from.x, shape.to.y - shape.from.y) >= 4
    case 'pen':
    case 'mosaic':
      return shape.points.length > 0
    case 'text':
      return shape.text.trim() !== ''
  }
}

/** 画笔加一个点：离上一个点太近（不到 1.5 像素）就不加，免得一笔几千个点 */
export function addPoint(points: Point[], p: Point): Point[] {
  const last = points[points.length - 1]
  if (last && Math.hypot(last.x - p.x, last.y - p.y) < 1.5) return points
  return [...points, p]
}

/** 马赛克一格多大：图越大格子越大，看起来差不多 */
export function mosaicBlock(width: number, height: number): number {
  return Math.max(6, Math.round(Math.max(width, height) / 110))
}

/** 太大的图先缩小再编辑（手机拍的照片、多屏截图），长边最多这么多像素 */
export const MAX_EDIT_SIDE = 4096

export function fitSize(width: number, height: number, max = MAX_EDIT_SIDE): { width: number; height: number } {
  const long = Math.max(width, height)
  if (long <= max) return { width, height }
  const k = max / long
  return { width: Math.round(width * k), height: Math.round(height * k) }
}

/** 能编辑的图片：常见的位图。GIF 编辑后会丢掉动画，SVG 不是位图，都不给编辑 */
export function isEditableImage(type: string): boolean {
  return ['image/png', 'image/jpeg', 'image/webp', 'image/bmp'].includes(type.toLowerCase())
}

/** 编辑后存成什么：照片（JPEG）还是 JPEG，别的用 PNG（截图里的字清楚） */
export function outputType(originalType: string): 'image/png' | 'image/jpeg' {
  return originalType.toLowerCase() === 'image/jpeg' ? 'image/jpeg' : 'image/png'
}

/** 编辑后的文件名：原名换成新格式的扩展名 */
export function editedName(name: string, type: 'image/png' | 'image/jpeg'): string {
  const ext = type === 'image/png' ? '.png' : '.jpg'
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name || 'image'
  return base + ext
}
