// 把图和标注画到 canvas 上。编辑时画在屏幕上的画布，导出时画在裁好大小的画布上，用的是同一套画法。
import { rectToView, viewMatrix, viewSize } from './crop'
import { arrowHead, mosaicBlock, type Doc, type Shape } from './shapes'

export const FONT_FAMILY = '"DM Sans Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
export const LINE_HEIGHT = 1.25

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  return c
}

/** 一段字画出来占多宽多高（原图像素） */
export function textSize(text: string, size: number): { w: number; h: number } {
  const lines = text.split('\n')
  const ctx = canvas(1, 1).getContext('2d')
  if (ctx) ctx.font = `600 ${size}px ${FONT_FAMILY}`
  // 量不出来就按字数估
  const width = (line: string) => ctx?.measureText(line)?.width ?? [...line].length * size * 0.6
  return { w: Math.max(...lines.map(width)), h: lines.length * size * LINE_HEIGHT }
}

/** 整张图打成马赛克的样子：先缩小再不加平滑地放大。马赛克笔刷画到哪里，就露出这张图的哪里 */
export function pixelate(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement | null {
  const block = mosaicBlock(width, height)
  const small = canvas(Math.max(1, Math.ceil(width / block)), Math.max(1, Math.ceil(height / block)))
  const sctx = small.getContext('2d')
  const out = canvas(width, height)
  const octx = out.getContext('2d')
  if (!sctx || !octx) return null
  sctx.drawImage(source, 0, 0, small.width, small.height)
  octx.imageSmoothingEnabled = false
  octx.drawImage(small, 0, 0, width, height)
  return out
}

/** 画一笔连起来的线（画笔、马赛克笔刷）。只有一个点时画一个圆点 */
function strokePoints(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[], width: number) {
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  if (points.length === 1) {
    ctx.arc(points[0].x, points[0].y, width / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.moveTo(points[0].x, points[0].y)
  for (const p of points.slice(1)) ctx.lineTo(p.x, p.y)
  ctx.stroke()
}

export interface Layers {
  /** pixelate() 的结果；没有就不画马赛克 */
  pixelated: HTMLCanvasElement | null
  /** 画马赛克用的临时画布，和 ctx 的画布一样大，反复用 */
  mask: HTMLCanvasElement | null
}

/** 画一个标注。ctx 上已经设好了坐标变换（导出裁剪时平移过） */
export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, layers: Layers) {
  ctx.save()
  switch (shape.kind) {
    case 'rect': {
      ctx.strokeStyle = shape.color
      ctx.lineWidth = shape.width
      ctx.lineJoin = 'round'
      const x = Math.min(shape.from.x, shape.to.x)
      const y = Math.min(shape.from.y, shape.to.y)
      ctx.strokeRect(x, y, Math.abs(shape.to.x - shape.from.x), Math.abs(shape.to.y - shape.from.y))
      break
    }
    case 'arrow': {
      const [left, right] = arrowHead(shape.from, shape.to, shape.width)
      ctx.strokeStyle = shape.color
      ctx.fillStyle = shape.color
      ctx.lineWidth = shape.width
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      // 线画到箭头底边的中点为止，免得粗线从尖上戳出来
      const base = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }
      ctx.beginPath()
      ctx.moveTo(shape.from.x, shape.from.y)
      ctx.lineTo(base.x, base.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(shape.to.x, shape.to.y)
      ctx.lineTo(left.x, left.y)
      ctx.lineTo(right.x, right.y)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      break
    }
    case 'pen':
      ctx.strokeStyle = shape.color
      ctx.fillStyle = shape.color
      strokePoints(ctx, shape.points, shape.width)
      break
    case 'text': {
      ctx.fillStyle = shape.color
      ctx.font = `600 ${shape.size}px ${FONT_FAMILY}`
      ctx.textBaseline = 'top'
      // 白字、黄字在浅色图上看不清：浅色字描一圈深色边，深色字描一圈浅色边
      ctx.strokeStyle = isLight(shape.color) ? 'rgb(0 0 0 / 55%)' : 'rgb(255 255 255 / 70%)'
      ctx.lineWidth = Math.max(2, shape.size / 8)
      ctx.lineJoin = 'round'
      ctx.translate(shape.at.x, shape.at.y)
      if (shape.view) {
        // 写字时图是转过、翻过的：反着转回来，摆好以后字是正的（转 90° 的倍数，反过来就是转置）
        const [a, b, c, d] = viewMatrix(shape.view, 1, 1)
        ctx.transform(a, c, b, d, 0, 0)
      }
      shape.text.split('\n').forEach((line, i) => {
        const y = i * shape.size * LINE_HEIGHT
        ctx.strokeText(line, 0, y)
        ctx.fillText(line, 0, y)
      })
      break
    }
    case 'mosaic': {
      const { pixelated, mask } = layers
      const mctx = mask?.getContext('2d')
      if (!pixelated || !mask || !mctx) break
      // 在临时画布上画出笔刷经过的形状，再只在形状里面填上打好马赛克的图，最后贴回去
      mctx.save()
      mctx.setTransform(1, 0, 0, 1, 0, 0)
      mctx.globalCompositeOperation = 'source-over'
      mctx.clearRect(0, 0, mask.width, mask.height)
      mctx.setTransform(ctx.getTransform())
      mctx.strokeStyle = '#000'
      mctx.fillStyle = '#000'
      strokePoints(mctx, shape.points, shape.width)
      mctx.globalCompositeOperation = 'source-in'
      mctx.drawImage(pixelated, 0, 0)
      mctx.restore()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(mask, 0, 0)
      break
    }
  }
  ctx.restore()
}

/** 粗略判断颜色亮不亮（只认 #rrggbb） */
function isLight(color: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (!m) return false
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16))
  return 0.299 * r + 0.587 * g + 0.114 * b > 160
}

/** 原图加上所有标注 */
export function drawDoc(ctx: CanvasRenderingContext2D, image: CanvasImageSource, shapes: Shape[], layers: Layers) {
  ctx.drawImage(image, 0, 0)
  for (const shape of shapes) drawShape(ctx, shape, layers)
}

/** 导出：画好标注、转好、翻好、裁好，变成图片文件的内容。画不了（极少见：内存不够）返回 null */
export async function exportDoc(
  image: CanvasImageSource,
  width: number,
  height: number,
  doc: Doc,
  type: 'image/png' | 'image/jpeg',
): Promise<Blob | null> {
  const shown = viewSize(doc, width, height)
  const crop = doc.crop ? rectToView(doc.crop, doc, width, height) : { x: 0, y: 0, w: shown.width, h: shown.height }
  const out = canvas(crop.w, crop.h)
  const ctx = out.getContext('2d')
  if (!ctx) return null
  if (type === 'image/jpeg') {
    // JPEG 没有透明：先铺白底
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, crop.w, crop.h)
  }
  ctx.translate(-crop.x, -crop.y)
  ctx.transform(...viewMatrix(doc, width, height))
  const needsMosaic = doc.shapes.some((s) => s.kind === 'mosaic')
  const layers: Layers = {
    pixelated: needsMosaic ? pixelate(image, width, height) : null,
    mask: needsMosaic ? canvas(crop.w, crop.h) : null,
  }
  drawDoc(ctx, image, doc.shapes, layers)
  return new Promise((resolve) => out.toBlob((blob) => resolve(blob), type, 0.92))
}
