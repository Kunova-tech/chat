import { useMemo, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Attachment } from '../api/types'
import { isEditableImage } from '../snip/shapes'
import { CloseIcon, PencilIcon, PlusIcon, SendIcon, TrashIcon } from '../ui/icons'
import { isPhotoDraft, type AttachmentDraft } from './attachmentDrafts'
import { ImageViewer } from './ImageViewer'

// 输入框里还没发的照片：整屏看、放大看细节，用的是看大图那一套（双指、滚轮放大，双击放大还原，放大后拖着看，左右翻，下拉关闭）。
// 图片是选文件时就有的本地预览（blob:），不用等上传完；这里不新建地址，什么时候释放还是 attachmentDrafts 管

/** 草稿当成看大图认得的附件，id 用草稿的 key；有本地预览的视频当视频放 */
const asAttachment = (d: AttachmentDraft): Attachment => ({
  id: d.key, fileName: d.name, mimeType: d.type, size: d.size, width: null, height: null, image: isPhotoDraft(d), thumbnail: false,
})

/** 发图预览（像 WhatsApp）：下面一排缩略图、说明框和发送按钮 */
export interface SendPreview {
  /** 说明就是输入框里的字，和图一起发成一条消息 */
  caption: string
  onCaption: (text: string) => void
  onRemove: (key: string) => void
  /** 再加几张（关掉预览、打开选图，选好回到预览） */
  onAdd?: () => void
  onSend: () => void
  canSend: boolean
  /** 在回复哪条（编辑别人的图时自动引用原消息）：说明框上面一条，能取消 */
  reply?: { title: string; text: string; onCancel: () => void }
}

/**
 * 能编辑的照片，顶栏 × 左边有「编辑」：关掉看图、打开裁剪标注（和卡片上的笔一样）。
 * 给了 preview 时是发图预览（手机上选好、拍好照片后）：顶栏多「去掉这张」，下面是缩略图、说明框和发送
 */
export function DraftPhotoViewer({ drafts, currentKey, onShow, onEdit, preview, onClose }: {
  /** 能看的待发照片（有本地预览的图片；发图预览时也有视频），按输入框里的顺序 */
  drafts: AttachmentDraft[]
  currentKey: string
  onShow: (key: string) => void
  onEdit: (key: string) => void
  preview?: SendPreview
  onClose: () => void
}) {
  const { t } = useTranslation()
  const images = useMemo(() => drafts.map(asAttachment), [drafts])
  const srcOf = useMemo(() => {
    const urls = new Map(drafts.map((d) => [d.key, d.previewUrl ?? '']))
    return (a: Attachment) => urls.get(a.id) ?? ''
  }, [drafts])
  const stop = (e: SyntheticEvent) => e.stopPropagation()
  // 挂到 <body> 下面，不吃输入框的样式；React 的事件仍会顺着组件树冒泡到输入框，所以按键、点击在这里拦住
  return createPortal(
    <div className="draft-photo-viewer" onKeyDown={stop} onClick={stop}>
      <ImageViewer
        images={images}
        currentId={currentKey}
        onShow={onShow}
        onClose={onClose}
        srcOf={srcOf}
        tools={(a) => (
          <>
            {isEditableImage(a.mimeType) && (
              <button type="button" className="icon-button" aria-label={t('snip.edit', { name: a.fileName })}
                title={t('snip.edit', { name: a.fileName })} onClick={() => onEdit(a.id)}>
                <PencilIcon />
              </button>
            )}
            {preview && (
              <button type="button" className="icon-button" aria-label={t('chat.removeFile', { name: a.fileName })}
                title={t('chat.removeFile', { name: a.fileName })} onClick={() => preview.onRemove(a.id)}>
                <TrashIcon />
              </button>
            )}
          </>
        )}
        footer={preview && <PreviewFooter drafts={drafts} currentKey={currentKey} onShow={onShow} preview={preview} />}
      />
    </div>,
    document.body,
  )
}

function PreviewFooter({ drafts, currentKey, onShow, preview }: {
  drafts: AttachmentDraft[]
  currentKey: string
  onShow: (key: string) => void
  preview: SendPreview
}) {
  const { t } = useTranslation()
  return (
    <div className="send-preview">
      {(drafts.length > 1 || preview.onAdd) && (
        <ul className="send-preview-thumbs" aria-label={t('chat.photosCount', { count: drafts.length })}>
          {drafts.map((d) => (
            <li key={d.key}>
              <button type="button" className="send-preview-thumb" aria-pressed={d.key === currentKey}
                aria-label={t(isPhotoDraft(d) ? 'chat.openImage' : 'chat.openVideo', { name: d.name })} onClick={() => onShow(d.key)}>
                {isPhotoDraft(d) ? <img src={d.previewUrl ?? undefined} alt="" draggable={false} />
                  : <video src={d.previewUrl ?? undefined} muted playsInline preload="metadata" />}
              </button>
            </li>
          ))}
          {preview.onAdd && (
            <li>
              <button type="button" className="send-preview-thumb is-add" aria-label={t('chat.addMorePhotos')} title={t('chat.addMorePhotos')}
                onClick={preview.onAdd}>
                <PlusIcon />
              </button>
            </li>
          )}
        </ul>
      )}
      {preview.reply && (
        <div className="send-preview-reply">
          <span className="send-preview-reply-text">
            <span className="send-preview-reply-title name-clip">{preview.reply.title}</span>
            <span className="name-clip">{preview.reply.text}</span>
          </span>
          <button type="button" className="icon-button icon-button-small" aria-label={t('chat.cancelReply')} title={t('chat.cancelReply')}
            onClick={preview.reply.onCancel}>
            <CloseIcon />
          </button>
        </div>
      )}
      <div className="send-preview-row">
        <textarea
          className="send-preview-caption"
          rows={1}
          value={preview.caption}
          placeholder={t('chat.addCaption')}
          aria-label={t('chat.addCaption')}
          maxLength={4000}
          onChange={(e) => preview.onCaption(e.target.value)}
        />
        <button type="button" className="send-preview-send" aria-label={t('chat.send')} title={t('chat.send')}
          disabled={!preview.canSend} onClick={preview.onSend}>
          <SendIcon />
        </button>
      </div>
    </div>
  )
}
