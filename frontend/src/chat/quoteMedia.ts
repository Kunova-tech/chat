import type { TFunction } from 'i18next'
import { fileUrl, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'

// 回复引用（消息里的、输入框上方的）里被回复的那个附件：图片和有封面的视频显示一个小图，
// 正文是空的（只发了图片、文件）时用「图片」「视频」「语音」或文件名代替

/** 能画成小图的附件（图片，或服务器截了封面的视频）的地址，别的是 null */
export function quoteThumbUrl(a: Attachment | null | undefined) {
  if (!a) return null
  if (a.image) return a.thumbnail ? thumbnailUrl(a.id) : fileUrl(a.id)
  if (a.mimeType.startsWith('video/') && a.thumbnail) return thumbnailUrl(a.id)
  return null
}

/** 正文是空的时候引用里那一句 */
export function attachmentLabel(a: Attachment, t: TFunction) {
  if (a.durationMs != null) return t('chat.quoteVoice')
  if (a.round) return t('chat.roundMessage')
  if (a.image) return t('chat.quotePhoto')
  if (a.mimeType.startsWith('video/')) return t('chat.quoteVideo')
  return a.fileName
}
