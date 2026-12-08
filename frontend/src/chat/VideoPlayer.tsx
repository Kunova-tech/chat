import { useTranslation } from 'react-i18next'
import { fileUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { fixInfiniteDuration } from './videoDuration'

/**
 * 消息里的视频：浏览器自带的播放器（播放、拖进度、全屏）。封面是第一帧（#t=0.1 让 iPhone 也先画出来），
 * 只先拿开头一点数据（preload=metadata），点了播放才往下载；后端支持 Range，拖进度只下要的那段。
 */
export function VideoPlayer({ attachment: a }: { attachment: Attachment }) {
  const { t } = useTranslation()
  return (
    <video
      className="attachment-video"
      src={`${fileUrl(a.id)}#t=0.1`}
      controls
      playsInline
      preload="metadata"
      aria-label={t('chat.video', { name: a.fileName })}
      onLoadedMetadata={(e) => fixInfiniteDuration(e.currentTarget)}
    />
  )
}
