// 头像裁剪的算术：一个正方形框，图片在框后面拖动、缩放，保存时从原图取框里那一块。
// 约定：zoom 是「原图 1 像素在框里画多大」；offset 是图片中心离框中心多远（框里的像素，往右往下为正）。

export interface View {
  /** 正方形框的边长（像素） */
  size: number
}

export interface ImageSize {
  width: number
  height: number
}

export interface Offset {
  x: number
  y: number
}

/** 最小缩放：图片的短边刚好盖满框 */
export function minZoom(image: ImageSize, viewSize: number): number {
  return viewSize / Math.min(image.width, image.height)
}

/** 把偏移拉回范围内，让图片始终盖满正方形框（四条边都不能进到框里） */
export function clampOffset(view: View, image: ImageSize, zoom: number, offset: Offset): Offset {
  const limitX = Math.max(0, (image.width * zoom - view.size) / 2)
  const limitY = Math.max(0, (image.height * zoom - view.size) / 2)
  return { x: clamp(offset.x, limitX), y: clamp(offset.y, limitY) }
}

/** 框里看到的那一块在原图上的位置：左上角 (sx, sy)，边长 sSize。导出 512×512 时就从原图取这一块 */
export function sourceRect(view: View, image: ImageSize, zoom: number, offset: Offset) {
  const sSize = view.size / zoom
  return {
    sx: image.width / 2 - offset.x / zoom - sSize / 2,
    sy: image.height / 2 - offset.y / zoom - sSize / 2,
    sSize,
  }
}

// 写成这样而不是 Math.min/max：limit 是 0 时得到 0 而不是 -0，测试里 toEqual 才相等
function clamp(value: number, limit: number) {
  if (value > limit) return limit
  if (value < -limit) return limit === 0 ? 0 : -limit
  return value
}
