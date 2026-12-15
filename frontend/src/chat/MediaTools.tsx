import { lazy, Suspense, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { fileUrl, formatSize } from '../api/files'
import type { Attachment } from '../api/types'
import { isEditableImage } from '../snip/shapes'
import { ArrowUpRightIcon, DownloadIcon, PencilIcon } from '../ui/icons'
import { ForwardDialog } from './ForwardDialog'
import { isVideoAttachment } from './imageGallery'
import { sendEditedImage, type MediaSource } from './mediaSource'

/** 弹窗挂在哪：应用的外框，没有（测试里）就是 <body> */
const dialogRoot = () => document.querySelector('.app') ?? document.body

// 图片标注编辑器用到时才下载
const ImageEditor = lazy(() => import('../snip/ImageEditor').then((m) => ({ default: m.ImageEditor })))

/**
 * 看大图顶栏的按钮（消息里的图和视频）：编辑（能编辑的图片）、转发（只转这一个）、下载。
 * 编辑：把原图下载下来打开裁剪标注，点「完成」放进这个会话的输入框（引用原消息），关掉看图、打开发图预览写说明再发
 */
export function MediaTools({ attachment: a, source, onClose }: {
  attachment: Attachment
  source: MediaSource | undefined
  /** 关掉看图 */
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const [forwarding, setForwarding] = useState(false)
  const [editing, setEditing] = useState<File | null>(null)
  const [note, setNote] = useState<'loading' | 'failed' | 'full' | 'forwarded' | null>(null)
  const [forwardedTo, setForwardedTo] = useState(0)
  const video = isVideoAttachment(a)
  const canEdit = !!source && !video && isEditableImage(a.mimeType ?? '')

  const startEdit = async () => {
    setNote('loading')
    try {
      const res = await fetch(fileUrl(a.id))
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      setEditing(new File([blob], a.fileName, { type: blob.type || a.mimeType }))
      setNote(null)
    } catch {
      setNote('failed')
    }
  }

  const downloadLabel = video ? t('chat.downloadOriginalVideo', { size: formatSize(a.size, i18n.language) }) : t('chat.download')
  return (
    <>
      {note && note !== 'loading' && (
        <span className="viewer-note" role="status">
          {note === 'forwarded' ? t('chat.forwarded', { count: forwardedTo }) : t(note === 'full' ? 'chat.tooMany' : 'chat.editImageFailed')}
        </span>
      )}
      {canEdit && (
        <button type="button" className="icon-button" aria-label={t('chat.editImage')} title={t('chat.editImage')}
          disabled={note === 'loading'} onClick={() => void startEdit()}>
          <PencilIcon />
        </button>
      )}
      {source && (
        <button type="button" className="icon-button" aria-label={t('chat.forward')} title={t('chat.forward')}
          onClick={() => setForwarding(true)}>
          <ArrowUpRightIcon />
        </button>
      )}
      <a className="icon-button" href={fileUrl(a.id, true)} download={a.fileName} aria-label={downloadLabel} title={downloadLabel}>
        <DownloadIcon />
      </a>
      {/* 弹窗挂到外框（.app）下：放在看图顶栏里时，弹窗里的输入框拿到焦点会把看图整个往旁边滚；
          不挂 <body> 是因为手机上弹窗的样式（整屏的编辑器）跟着 .app-mobile 走 */}
      {forwarding && source && createPortal(
        <ForwardDialog
          messages={[{ id: source.messageId, seq: source.seq }]}
          attachmentId={a.id}
          onClose={(count) => {
            setForwarding(false)
            if (count > 0) {
              setForwardedTo(count)
              setNote('forwarded')
            }
          }}
        />,
        dialogRoot(),
      )}
      {editing && source && createPortal(
        <Suspense fallback={null}>
          <ImageEditor
            file={editing}
            onClose={() => setEditing(null)}
            onDone={(edited) => {
              setEditing(null)
              if (!sendEditedImage(source, edited)) return setNote('full')
              onClose()
            }}
          />
        </Suspense>,
        dialogRoot(),
      )}
    </>
  )
}
