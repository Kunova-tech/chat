import type { TFunction } from 'i18next'
import { ApiError } from '../api/client'
import { errorMessage } from '../lib/errors'
import { sourceRect, type Offset } from './cropSquare'

/** 浏览器能选的图片：服务器只认 JPEG、PNG，WebP 在这里画到画布上转成 JPEG 再传 */
export const ACCEPT = ['image/jpeg', 'image/png', 'image/webp']
export const MAX_BYTES = 10 * 1024 * 1024
/** 裁剪框边长（页面像素）和导出的照片边长 */
export const VIEW = { size: 280 }
export const OUT = 512

export interface Crop {
  bitmap: ImageBitmap
  zoom: number
  offset: Offset
}

/** 按 EXIF 方向转正再解码；老浏览器不认 imageOrientation 这个选项时退回不带选项 */
export async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (e) {
    if (e instanceof TypeError) return createImageBitmap(file)
    throw e
  }
}

/** 把框里看到的那一块画到画布上（out × out）。先铺白底：透明的 PNG 转成 JPEG 不会变黑 */
export function paint(canvas: HTMLCanvasElement, crop: Crop, out: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const { sx, sy, sSize } = sourceRect(VIEW, crop.bitmap, crop.zoom, crop.offset)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, out, out)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(crop.bitmap, sx, sy, sSize, sSize, 0, 0, out, out)
  return true
}


/** 上传失败的错误码翻成文字：头像有自己的说法（10 MB，不是附件的 25 MB） */
export function uploadError(error: unknown, t: TFunction) {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_image') return t('profile.avatar.invalidImage')
    if (error.code === 'file_too_large' || error.status === 413) return t('profile.avatar.tooBig')
  }
  return errorMessage(error, t)
}
