// 表情用自己的图片显示（public/emoji/，谷歌 Noto 3D，scripts/make-noto-emoji.mjs 生成），所有设备看到的一样。
// 没有图的（面板里没有的、更新的表情）照旧用文字，由设备自己的字体画。
import { EMOJI_IMAGE_KEYS } from './emojiImages'

const KEYS = new Set(EMOJI_IMAGE_KEYS.split(' '))

/** 图片的文件名：码位的十六进制用 - 连起来，去掉 FE0F（有没有 FE0F 都是同一个表情） */
export function emojiKey(emoji: string): string {
  return [...emoji]
    .map((c) => c.codePointAt(0)!)
    .filter((cp) => cp !== 0xfe0f)
    .map((cp) => cp.toString(16))
    .join('-')
}

/** 这个表情的图片地址；没有图为 null */
export function emojiSrc(emoji: string): string | null {
  const key = emojiKey(emoji)
  return KEYS.has(key) ? `${import.meta.env.BASE_URL}emoji/noto/${key}.webp` : null
}

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null
const MAYBE_EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u

export type EmojiPart = string | { emoji: string }

/** 把一段文字拆成普通文字和有图的表情（按「用户看到的一个字」拆，组合表情、国旗不会被拆开） */
export function splitEmoji(text: string): EmojiPart[] {
  if (!segmenter || !MAYBE_EMOJI.test(text)) return [text]
  const parts: EmojiPart[] = []
  let plain = ''
  for (const { segment } of segmenter.segment(text)) {
    if (MAYBE_EMOJI.test(segment) && emojiSrc(segment)) {
      if (plain) parts.push(plain)
      plain = ''
      parts.push({ emoji: segment })
    } else {
      plain += segment
    }
  }
  if (plain) parts.push(plain)
  return parts
}

/** 这段字里有没有要画成图片的表情 */
export function hasEmojiImage(text: string): boolean {
  return splitEmoji(text).some((p) => typeof p !== 'string')
}
