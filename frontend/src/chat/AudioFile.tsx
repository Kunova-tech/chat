import { useTranslation } from 'react-i18next'
import { fileUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { DownloadIcon } from '../ui/icons'
import { useAudioFile } from './useAudioFile'

/**
 * 消息里的一个音频文件：样子还是文件卡片，左边的图标换成播放键，右边照旧下载。
 * 放的时候名字下面多一条进度（点哪里、拖到哪里就从哪里放），写着「放到哪 / 总长」。
 * 和语音一样第一次点播放才下载，下载下来按记下的类型包一层再放（下载接口一律回 application/octet-stream）。
 * 同一时间只放一段（soundFocus）。放完 onEnded，由外面决定要不要接着放同一条消息里的下一个（autoPlay）。
 */
export function AudioFile({ attachment: a, lang, ...next }: {
  attachment: Attachment
  lang: string
  /** 外面要它从头开始放（上一首放完了） */
  autoPlay?: boolean
  onAutoPlayed?: () => void
  onEnded?: () => void
}) {
  const { t } = useTranslation()
  const { state, toggle, meta, label, glyph, bar } = useAudioFile(a, lang, next)
  return (
    <div className={`attachment-file attachment-audio is-${state}`}>
      <button type="button" className="attachment-audio-play" aria-label={label} aria-busy={state === 'loading' || undefined} onClick={toggle}>
        {glyph}
      </button>
      <span className="attachment-file-text">
        <span className="attachment-file-name">{a.fileName}</span>
        <span className="attachment-file-size">{meta}</span>
        {bar}
      </span>
      <a className="attachment-audio-download" href={fileUrl(a.id, true)} download={a.fileName} title={t('chat.download')}
        aria-label={`${t('chat.download')} ${a.fileName}`}>
        <DownloadIcon className="attachment-file-download" />
      </a>
    </div>
  )
}
