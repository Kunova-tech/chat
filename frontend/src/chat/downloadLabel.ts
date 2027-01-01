import type { TFunction } from 'i18next'
import { formatSize } from '../api/files'
import type { Attachment } from '../api/types'
import { isVideoAttachment } from './imageGallery'

/** 下载按钮上的字：视频写明多大；原片有期限的写留到哪天，已经换成压缩版的说清楚（ADR-0045） */
export function downloadLabel(a: Attachment, t: TFunction, lang: string) {
  const video = isVideoAttachment(a)
  const size = formatSize(a.size, lang)
  if (a.compressed) return t(video ? 'chat.downloadCompressedVideo' : 'chat.downloadCompressedPhoto', { size })
  if (a.originalUntil) {
    const date = new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { month: 'short', day: 'numeric' }).format(new Date(a.originalUntil))
    return t(video ? 'chat.downloadOriginalVideoUntil' : 'chat.downloadOriginalPhotoUntil', { size, date })
  }
  return video ? t('chat.downloadOriginalVideo', { size }) : t('chat.download')
}
