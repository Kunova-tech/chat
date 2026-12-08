import type { TFunction } from 'i18next'

/** 贴纸在文字里的说法：「贴纸 😂」，没配表情就是「贴纸」（引用、置顶横幅、动态里用） */
export function stickerLabel(sticker: { emoji?: string | null }, t: TFunction) {
  return sticker.emoji ? t('stickers.stickerWith', { emoji: sticker.emoji }) : t('stickers.sticker')
}
