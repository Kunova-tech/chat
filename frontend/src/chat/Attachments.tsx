import { Fragment, useContext, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, formatSize, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { DownloadIcon, FileIcon } from '../ui/icons'
import { ImageGallery } from './imageGallery'
import { ImageViewer } from './ImageViewer'
import { IMAGE_MARK } from './inlineImages'
import { VideoPlayer } from './VideoPlayer'
import { VoicePlayer } from './VoicePlayer'

/** 文件类型的简短标记，显示在文件图标上：PDF、ZIP、DOCX… */
function extension(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot > name.length - 6 ? name.slice(dot + 1).toUpperCase() : ''
}

/**
 * 消息里的附件：图片排成格子（点开看大图），其他文件是一张张能下载的卡片。
 * 正文里记了图片位置（图文穿插，见 inlineImages.ts）时，传 body 和 renderText：字和前几张图按顺序排，剩下的附件照旧排在下面
 */
export function AttachmentList({ attachments, body, renderText }: {
  attachments: Attachment[]
  body?: string
  renderText?: (text: string) => ReactNode
}) {
  const { i18n, t } = useTranslation()
  // 正在看哪张图；inGallery：在整个会话的图片里翻（消息列表里），否则只翻这条消息里的
  const [viewing, setViewing] = useState<{ id: string; inGallery: boolean } | null>(null)
  const gallery = useContext(ImageGallery)
  const parts = body !== undefined && renderText && body.includes(IMAGE_MARK) ? body.split(IMAGE_MARK) : null
  if (attachments.length === 0 && !parts) return null
  // 看大图时按消息里的顺序翻：先是夹在字中间的，再是下面格子里的
  const allImages = attachments.filter((a) => a.image)
  const inline = parts ? allImages.slice(0, parts.length - 1) : []
  const rest = attachments.filter((a) => !inline.includes(a))
  const images = rest.filter((a) => a.image)
  const voices = rest.filter((a) => !a.image && a.durationMs)
  // 视频（后端按文件头认出来的 video/*）在消息里直接播放
  const isVideo = (a: Attachment) => !a.image && !a.durationMs && (a.mimeType ?? '').startsWith('video/')
  const videos = rest.filter(isVideo)
  const files = rest.filter((a) => !a.image && !a.durationMs && !isVideo(a))
  const imageButton = (a: Attachment, inlined: boolean) => (
    <button
      key={a.id}
      type="button"
      className={`attachment-image${inlined ? ' is-inline' : ''}`}
      aria-label={t('chat.openImage', { name: a.fileName })}
      onClick={(e) => {
        e.stopPropagation()
        setViewing({ id: a.id, inGallery: !!gallery?.some((g) => g.id === a.id) })
      }}
    >
      <img
        src={a.thumbnail ? thumbnailUrl(a.id) : fileUrl(a.id)}
        alt=""
        loading="lazy"
        width={a.width ?? undefined}
        height={a.height ?? undefined}
      />
    </button>
  )
  return (
    <>
      {parts && (
        <div className="msg-inline">
          {parts.map((part, i) => (
            <Fragment key={i}>
              {part !== '' && <div className="msg-inline-text">{renderText!(part)}</div>}
              {i < inline.length && imageButton(inline[i], true)}
            </Fragment>
          ))}
        </div>
      )}
      {rest.length > 0 && (
        <AttachmentBlock voices={voices} videos={videos} files={files} images={images} lang={i18n.language}
          imageButton={(a) => imageButton(a, false)} />
      )}
      {viewing !== null && (
        // 看图窗口里的点击不要冒到消息上（点消息会选中它）
        <span onClick={(e) => e.stopPropagation()}>
          <ImageViewer images={viewing.inGallery && gallery ? gallery : allImages} currentId={viewing.id}
            onShow={(id) => setViewing({ ...viewing, id })} onClose={() => setViewing(null)} />
        </span>
      )}
    </>
  )
}

function AttachmentBlock({ voices, videos, files, images, lang, imageButton }: {
  voices: Attachment[]
  videos: Attachment[]
  files: Attachment[]
  images: Attachment[]
  lang: string
  imageButton: (a: Attachment) => ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="attachments" onClick={(e) => e.stopPropagation()}>
      {voices.map((a) => (
        <VoicePlayer key={a.id} attachment={a} />
      ))}
      {videos.map((a) => (
        <VideoPlayer key={a.id} attachment={a} />
      ))}
      {images.length > 0 && (
        <div
          className={`attachment-images${images.length === 1 ? ' is-single' : ''}`}
          style={{ '--cols': Math.min(images.length, 3) } as CSSProperties}
        >
          {images.map((a) => imageButton(a))}
        </div>
      )}
      {files.map((a) => (
        <a key={a.id} className="attachment-file" href={fileUrl(a.id, true)} download={a.fileName} title={t('chat.download')}>
          <span className="attachment-file-icon" aria-hidden="true">
            <FileIcon width={26} height={26} />
            <span className="attachment-file-ext">{extension(a.fileName)}</span>
          </span>
          <span className="attachment-file-text">
            <span className="attachment-file-name">{a.fileName}</span>
            <span className="attachment-file-size">{formatSize(a.size, lang)}</span>
          </span>
          <DownloadIcon className="attachment-file-download" />
        </a>
      ))}
    </div>
  )
}
