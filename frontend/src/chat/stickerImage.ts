// 做贴纸：在浏览器里把选好的图画成透明背景的 PNG（最长边 512，和 Telegram 一样），可以裁成正方形、加白边。
// 服务器只认 PNG / JPEG / GIF，WebP 也在这里转成 PNG；服务器会再检查、重新编码一次。
import { VIEW, type Crop } from '../profile/cropImage'
import { sourceRect } from '../profile/cropSquare'

/** 贴纸最长边 */
export const STICKER_SIDE = 512
/** 白边宽度（512 的贴纸上的像素） */
export const OUTLINE = 12

/** 浏览器能选的图片 */
export const STICKER_ACCEPT = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
export const STICKER_MAX_BYTES = 10 * 1024 * 1024
/** GIF 原样上传，按服务器收的上限（5 MB） */
export const GIF_MAX_BYTES = 5 * 1024 * 1024

export interface StickerLayout {
  /** 画布大小 */
  width: number
  height: number
  /** 图片画在 (pad, pad)，大小 drawWidth × drawHeight */
  pad: number
  drawWidth: number
  drawHeight: number
}

/** sw × sh 的一块图放进贴纸：最长边（连白边）正好 512，小图也放大到 512 */
export function stickerLayout(sw: number, sh: number, outline: boolean): StickerLayout {
  const pad = outline ? OUTLINE : 0
  const scale = (STICKER_SIDE - pad * 2) / Math.max(sw, sh)
  const drawWidth = Math.max(1, Math.round(sw * scale))
  const drawHeight = Math.max(1, Math.round(sh * scale))
  return { width: drawWidth + pad * 2, height: drawHeight + pad * 2, pad, drawWidth, drawHeight }
}

/** 要从原图取哪一块：裁成正方形时是裁剪框里那一块，不然是整张 */
export function stickerSource(bitmap: ImageBitmap, crop: Crop | null) {
  if (!crop) return { sx: 0, sy: 0, sw: bitmap.width, sh: bitmap.height }
  const { sx, sy, sSize } = sourceRect(VIEW, bitmap, crop.zoom, crop.offset)
  return { sx, sy, sw: sSize, sh: sSize }
}

/** 画贴纸，返回画布（预览直接显示它，保存时转成 PNG）。浏览器不给 2D 画布时返回 null */
export function drawSticker(bitmap: ImageBitmap, crop: Crop | null, outline: boolean): HTMLCanvasElement | null {
  const { sx, sy, sw, sh } = stickerSource(bitmap, crop)
  const layout = stickerLayout(sw, sh, outline)
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingQuality = 'high'
  const { pad, drawWidth, drawHeight } = layout
  if (outline) {
    // 白边：把图往四周挪一圈画成白色剪影，再把原图盖在中间
    const shape = document.createElement('canvas')
    shape.width = layout.width
    shape.height = layout.height
    const s = shape.getContext('2d')
    if (s) {
      const steps = 24
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * Math.PI * 2
        s.drawImage(bitmap, sx, sy, sw, sh, pad + Math.cos(angle) * pad, pad + Math.sin(angle) * pad, drawWidth, drawHeight)
      }
      s.globalCompositeOperation = 'source-in'
      s.fillStyle = '#fff'
      s.fillRect(0, 0, shape.width, shape.height)
      ctx.drawImage(shape, 0, 0)
    }
  }
  ctx.drawImage(bitmap, sx, sy, sw, sh, pad, pad, drawWidth, drawHeight)
  return canvas
}

/** 聊天里显示的大小：最长边 160（手机上靠 CSS 再小一点），不放大到比原图大 */
export const STICKER_VIEW = 160

export function stickerSize(sticker: { width: number; height: number }, side = STICKER_VIEW) {
  const scale = Math.min(1, side / Math.max(sticker.width, sticker.height, 1))
  return { width: Math.max(1, Math.round(sticker.width * scale)), height: Math.max(1, Math.round(sticker.height * scale)) }
}

/** 把 list 里第 i 个和它前（-1）或后（+1）一个换位置（管理贴纸时的上下箭头） */
export function swap<T>(list: T[], i: number, step: -1 | 1): T[] {
  const j = i + step
  if (j < 0 || j >= list.length) return list
  const next = [...list]
  ;[next[i], next[j]] = [next[j], next[i]]
  return next
}

export const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
