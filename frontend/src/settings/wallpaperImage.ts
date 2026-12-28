import type { TFunction } from 'i18next'
import { ApiError } from '../api/client'
import { errorMessage } from '../lib/errors'
import { ACCEPT, decode } from '../profile/cropImage'

/** 手机拍的原图常常十几 MB；传之前在这里缩小，所以比头像放得宽 */
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024
/** 传上去的最长边，和服务器存的一样 */
const MAX_SIDE = 2560

/** 选的图片能不能用；能用是 null */
export function wrongFile(file: File, t: TFunction) {
  if (!ACCEPT.includes(file.type)) return t('profile.avatar.wrongType')
  if (file.size > MAX_SOURCE_BYTES) return t('appearance.photoTooBig')
  return null
}

/** 转正、缩小、存成 JPEG（透明的地方铺白）。打不开就抛错 */
export async function shrink(file: File): Promise<Blob> {
  const bitmap = await decode(file)
  try {
    const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * k))
    canvas.height = Math.max(1, Math.round(bitmap.height * k))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
    if (!blob) throw new Error('no blob')
    return blob
  } finally {
    bitmap.close()
  }
}

/** 上传失败的说法：只有服务器回的错才照错误码说，在本机就打不开的说「打不开」 */
export function photoError(error: unknown, t: TFunction) {
  if (!(error instanceof ApiError)) return error instanceof TypeError ? errorMessage(error, t) : t('profile.avatar.invalidImage')
  if (error.code === 'invalid_image') return t('profile.avatar.invalidImage')
  if (error.code === 'file_too_large' || error.status === 413) return t('appearance.photoTooBig')
  return errorMessage(error, t)
}
