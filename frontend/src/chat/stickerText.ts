import type { TFunction } from 'i18next'
import { ApiError } from '../api/client'
import { errorMessage } from '../lib/errors'
import { StickerFileError } from './stickerImage'

/** 贴纸在文字里的说法：「贴纸 😂」，没配表情就是「贴纸」（引用、置顶横幅、动态里用） */
export function stickerLabel(sticker: { emoji?: string | null }, t: TFunction) {
  return sticker.emoji ? t('stickers.stickerWith', { emoji: sticker.emoji }) : t('stickers.sticker')
}

const FILE_ERRORS = { wrong_type: 'stickers.wrongType', too_big: 'stickers.tooBig', gif_too_big: 'stickers.gifTooBig', invalid: 'stickers.invalidImage' } as const
const API_ERRORS: Record<string, string> = {
  favorites_full: 'stickers.favoritesFull',
  pack_full: 'stickers.packFull',
  invalid_image: 'stickers.invalidImage',
  file_too_large: 'stickers.gifTooBig',
  sticker_not_found: 'stickers.stickerGone',
  not_sticker_editor: 'stickers.notEditor',
}

/** 加贴纸、收藏、整理失败时给人看的话 */
export function stickerError(error: unknown, t: TFunction): string {
  if (error instanceof StickerFileError) return t(FILE_ERRORS[error.code])
  if (error instanceof ApiError && API_ERRORS[error.code]) return t(API_ERRORS[error.code])
  return errorMessage(error, t)
}
