import { useMemo, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Attachment } from '../api/types'
import { isEditableImage } from '../snip/shapes'
import { PencilIcon, SendIcon } from '../ui/icons'
import type { AttachmentDraft } from './attachmentDrafts'
import { ImageViewer } from './ImageViewer'

// 输入框里还没发的照片：整屏看、放大看细节，用的是看大图那一套（双指、滚轮放大，双击放大还原，放大后拖着看，左右翻，下拉关闭）。
// 图片是选文件时就有的本地预览（blob:），不用等上传完；这里不新建地址，什么时候释放还是 attachmentDrafts 管

/** 草稿当成看大图认得的附件，id 用草稿的 key */
const asAttachment = (d: AttachmentDraft): Attachment => ({
  id: d.key, fileName: d.name, mimeType: d.type, size: d.size, width: null, height: null, image: true, thumbnail: false,
})

/**
 * 能编辑的照片，顶栏 × 左边有「编辑」：关掉看图、打开裁剪标注（和卡片上的笔一样）。
 * 给了 onSend 时还有「发送」（手机相册面板里点图看大图时）：看完、编辑完直接发，不用先回输入框
 */
export function DraftPhotoViewer({ drafts, currentKey, onShow, onEdit, onSend, onClose }: {
  /** 能看的待发照片（有本地预览的图片），按输入框里的顺序 */
  drafts: AttachmentDraft[]
  currentKey: string
  onShow: (key: string) => void
  onEdit: (key: string) => void
  onSend?: () => void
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
            {onSend && (
              <button type="button" className="icon-button draft-photo-send" aria-label={t('chat.send')} title={t('chat.send')}
                onClick={onSend}>
                <SendIcon />
              </button>
            )}
          </>
        )}
      />
    </div>,
    document.body,
  )
}
