// 加贴纸前在浏览器里整理图片（ADR-0032）：不裁、不加白边，整张放进最长边 512 的透明 PNG（和 Telegram 一样）。
// GIF 动图原样上传（画到画布上会丢掉动画），服务器只去掉元数据。
// 服务器只认 PNG / JPEG / GIF，WebP 也在这里转成 PNG；服务器会再检查、重新编码一次。

/** 贴纸最长边 */
export const STICKER_SIDE = 512

/** 浏览器能选的图片 */
export const STICKER_ACCEPT = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
/** 选的图片最大 25 MB（会缩小）；GIF 原样上传，按服务器收的上限（5 MB） */
export const STICKER_MAX_BYTES = 25 * 1024 * 1024
export const GIF_MAX_BYTES = 5 * 1024 * 1024

export interface StickerLayout {
  width: number
  height: number
}

/** sw × sh 的图放进贴纸：最长边正好 512，小图也放大到 512 */
export function stickerLayout(sw: number, sh: number): StickerLayout {
  const scale = STICKER_SIDE / Math.max(sw, sh, 1)
  return { width: Math.max(1, Math.round(sw * scale)), height: Math.max(1, Math.round(sh * scale)) }
}

/** 加不了的原因：不是能用的图片、太大、打不开 */
export class StickerFileError extends Error {
  readonly code: 'wrong_type' | 'too_big' | 'gif_too_big' | 'invalid'

  constructor(code: StickerFileError['code']) {
    super(code)
    this.code = code
  }
}

/**
 * 把选的图片（或聊天里的图片）变成能上传的贴纸：GIF 原样，其他画成 PNG。
 * 不是 PNG / JPEG / WebP / GIF、太大、打不开时抛 StickerFileError
 */
export async function prepareSticker(file: Blob): Promise<Blob> {
  if (!STICKER_ACCEPT.includes(file.type)) throw new StickerFileError('wrong_type')
  if (file.type === 'image/gif') {
    if (file.size > GIF_MAX_BYTES) throw new StickerFileError('gif_too_big')
    return file
  }
  if (file.size > STICKER_MAX_BYTES) throw new StickerFileError('too_big')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new StickerFileError('invalid')
  }
  try {
    const { width, height } = stickerLayout(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new StickerFileError('invalid')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new StickerFileError('invalid')
    return png
  } finally {
    bitmap.close()
  }
}

/** 聊天里显示的大小：最长边 160（手机上靠 CSS 再小一点），不放大到比原图大 */
export const STICKER_VIEW = 160

export function stickerSize(sticker: { width: number; height: number }, side = STICKER_VIEW) {
  const scale = Math.min(1, side / Math.max(sticker.width, sticker.height, 1))
  return { width: Math.max(1, Math.round(sticker.width * scale)), height: Math.max(1, Math.round(sticker.height * scale)) }
}

/** 把 ids 里选中的挪到最前面，其余顺序不变（整理时的「移到最前」） */
export function moveToFront(ids: string[], chosen: ReadonlySet<string>): string[] {
  return [...ids.filter((id) => chosen.has(id)), ...ids.filter((id) => !chosen.has(id))]
}

/** 拖动：把 id 放到 target 的位置（往后拖放在它后面，往前拖放在它前面；拖到自己身上不变） */
export function moveTo(ids: string[], id: string, target: string): string[] {
  const from = ids.indexOf(id)
  const to = ids.indexOf(target)
  if (from < 0 || to < 0 || from === to) return ids
  const rest = ids.filter((x) => x !== id)
  const at = rest.indexOf(target) + (from < to ? 1 : 0)
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}
