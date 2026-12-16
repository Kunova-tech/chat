import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Attachment } from '../api/types'
import { isEditableImage, type Tool } from '../snip/shapes'
import { TOOLS } from '../snip/tools'
import { CloseIcon, PencilIcon, PlusIcon, ScissorsIcon, SendIcon, SmileIcon, TrashIcon } from '../ui/icons'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { isPhotoDraft, type AttachmentDraft } from './attachmentDrafts'
import { EmojiPanel } from './EmojiPanel'
import { ImageViewer, type PaneBounds, type ViewerInfo } from './ImageViewer'

// 输入框里还没发的照片：整屏看、放大看细节，用的是看大图那一套（双指、滚轮放大，双击放大还原，放大后拖着看，左右翻，下拉关闭）。
// 图片是选文件时就有的本地预览（blob:），不用等上传完；这里不新建地址，什么时候释放还是 attachmentDrafts 管

/** 草稿当成看大图认得的附件，id 用草稿的 key；有本地预览的视频当视频放 */
const asAttachment = (d: AttachmentDraft): Attachment => ({
  id: d.key, fileName: d.name, mimeType: d.type, size: d.size, width: null, height: null, image: isPhotoDraft(d), thumbnail: false,
})

/** 发图预览（像 WhatsApp）：下面是回复哪条、说明框、缩略图和发送 */
export interface SendPreview {
  /** 说明就是输入框里的字，和图一起发成一条消息 */
  caption: string
  onCaption: (text: string) => void
  /** 在说明框最后加一个表情 */
  onEmoji: (emoji: string) => void
  onRemove: (key: string) => void
  /** 再加几张（关掉预览、打开选图，选好回到预览） */
  onAdd?: () => void
  onSend: () => void
  canSend: boolean
  /** 电脑上回车发送（Shift+回车换行）；手机上回车换行 */
  enterSends: boolean
  /** 在回复哪条（编辑别人的图时自动引用原消息）：说明框上面一条，能取消 */
  reply?: { title: string; text: string; onCancel: () => void }
}

/**
 * 能编辑的照片，顶栏 × 左边有「编辑」：关掉看图、打开裁剪标注（和卡片上的笔一样）。
 * 给了 preview 时是发图预览（像 WhatsApp）：顶栏左边关闭，中间直接排开编辑工具（点哪个就用哪个打开编辑），右边去掉这张；
 * 下面是说明框（带表情）、缩略图、「＋」和大的发送键
 */
export function DraftPhotoViewer({ drafts, currentKey, onShow, onEdit, preview, onClose }: {
  /** 能看的待发照片（有本地预览的图片；发图预览时也有视频），按输入框里的顺序 */
  drafts: AttachmentDraft[]
  currentKey: string
  onShow: (key: string) => void
  onEdit: (key: string, tool?: Tool) => void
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
  // 电脑上的发图预览像 WhatsApp 网页版：只盖住聊天区域（标题下面），不盖会话列表和整个窗口
  const mobile = useMobileShell()
  const marker = useRef<HTMLSpanElement>(null)
  const pane = useConvoBounds(marker, !mobile && !!preview)
  // 挂到 <body> 下面，不吃输入框的样式；React 的事件仍会顺着组件树冒泡到输入框，所以按键、点击在这里拦住
  const viewer = (
    <div className="draft-photo-viewer" onKeyDown={stop} onClick={stop}>
      <ImageViewer
        images={images}
        currentId={currentKey}
        onShow={onShow}
        onClose={onClose}
        srcOf={srcOf}
        pane={pane === 'measuring' ? undefined : pane ?? undefined}
        tools={(a) => isEditableImage(a.mimeType) && (
          <button type="button" className="icon-button" aria-label={t('snip.edit', { name: a.fileName })}
            title={t('snip.edit', { name: a.fileName })} onClick={() => onEdit(a.id)}>
            <PencilIcon />
          </button>
        )}
        chrome={preview && ((a, info) => ({
          bar: <PreviewBar attachment={a} onClose={info.close} onEdit={onEdit} onRemove={preview.onRemove} focusClose={!preview.enterSends} />,
          footer: <PreviewFooter drafts={drafts} info={info} preview={preview} />,
        }))}
      />
    </div>
  )
  return (
    <>
      {/* 量聊天区域用：从这里往上找会话 */}
      <span ref={marker} hidden />
      {pane !== 'measuring' && createPortal(viewer, document.body)}
    </>
  )
}

/**
 * 聊天区域（会话标题下面到最下面）在窗口里的位置，窗口、竖栏变了跟着变。
 * 还没量好是 'measuring'（先不画，免得闪一下整屏）；不在会话里（或手机上）是 null，照旧整屏
 */
function useConvoBounds(marker: RefObject<HTMLElement | null>, enabled: boolean): PaneBounds | null | 'measuring' {
  const [bounds, setBounds] = useState<PaneBounds | null | 'measuring'>(enabled ? 'measuring' : null)
  useLayoutEffect(() => {
    const convo = enabled ? marker.current?.closest<HTMLElement>('.convo') ?? null : null
    const head = convo?.querySelector<HTMLElement>(':scope > .convo-head') ?? null
    /** 现在的位置；不在会话里是 null */
    const read = (): PaneBounds | null => {
      if (!convo) return null
      const r = convo.getBoundingClientRect()
      const top = head ? head.getBoundingClientRect().bottom : r.top
      return { top, left: r.left, width: r.width, height: r.bottom - top }
    }
    const measure = () => setBounds((old) => {
      const next = read()
      const same = next && old && old !== 'measuring' && old.top === next.top && old.left === next.left
        && old.width === next.width && old.height === next.height
      return same ? old : next
    })
    measure()
    if (!convo) return
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(convo)
    if (head) observer?.observe(head)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [marker, enabled])
  return bounds
}

function PreviewBar({ attachment: a, onClose, onEdit, onRemove, focusClose }: {
  attachment: Attachment
  /** 手机上焦点先放在关闭上（不弹键盘）；电脑上放进说明框，直接打字、回车发 */
  focusClose: boolean
  onClose: () => void
  onEdit: (key: string, tool?: Tool) => void
  onRemove: (key: string) => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <button type="button" className="viewer-round viewer-close" onClick={onClose} aria-label={t('common.close')} title={t('common.close')} autoFocus={focusClose}>
        <CloseIcon />
      </button>
      <span className="preview-tools" role="toolbar" aria-label={t('snip.tools')}>
        {isEditableImage(a.mimeType) && TOOLS.map(({ tool, Icon }) => (
          <button key={tool} type="button" className="preview-tool" aria-label={t(`snip.tool.${tool}`)} title={t(`snip.tool.${tool}`)}
            onClick={() => onEdit(a.id, tool)}>
            <Icon />
          </button>
        ))}
        {/* 视频：剪头尾、裁画面、转（chat/VideoEditor.tsx） */}
        {a.mimeType.startsWith('video/') && (
          <button type="button" className="preview-tool is-labelled" aria-label={t('chat.editVideo', { name: a.fileName })}
            title={t('chat.editVideo', { name: a.fileName })} onClick={() => onEdit(a.id)}>
            <ScissorsIcon />
            <span>{t('videoEditor.short')}</span>
          </button>
        )}
      </span>
      <button type="button" className="viewer-round is-plain" aria-label={t('chat.removeFile', { name: a.fileName })}
        title={t('chat.removeFile', { name: a.fileName })} onClick={() => onRemove(a.id)}>
        <TrashIcon />
      </button>
    </>
  )
}

function PreviewFooter({ drafts, info, preview }: { drafts: AttachmentDraft[]; info: ViewerInfo; preview: SendPreview }) {
  const { t } = useTranslation()
  const [emojiOpen, setEmojiOpen] = useState(false)
  // 电脑上像 WhatsApp 网页版：最下面一整条横线，缩略图在中间，发送键在右下角
  const mobile = useMobileShell()
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!preview.enterSends || e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    if (preview.canSend) preview.onSend()
  }
  return (
    <div className={`send-preview${mobile ? '' : ' is-desktop'}`}>
      {emojiOpen && (
        <div className="viewer-emoji">
          <EmojiPanel onPick={preview.onEmoji} />
        </div>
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
      <div className="send-preview-caption-box">
        <textarea
          className="send-preview-caption"
          rows={1}
          value={preview.caption}
          placeholder={t('chat.addCaption')}
          aria-label={t('chat.addCaption')}
          maxLength={4000}
          autoFocus={preview.enterSends}
          onChange={(e) => preview.onCaption(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="send-preview-emoji" aria-expanded={emojiOpen} aria-label={t('chat.emojiPanel')} title={t('chat.emojiPanel')}
          onClick={() => setEmojiOpen((open) => !open)}>
          <SmileIcon />
        </button>
      </div>
      <div className="send-preview-row">
        <ul className="send-preview-thumbs" aria-label={t('chat.photosCount', { count: drafts.length })}>
          {drafts.map((d, i) => (
            <li key={d.key}>
              <button type="button" className="send-preview-thumb" aria-pressed={i === info.index}
                aria-label={t(isPhotoDraft(d) ? 'chat.openImage' : 'chat.openVideo', { name: d.name })} onClick={() => info.show(d.key)}>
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
        <button type="button" className="send-preview-send" aria-label={t('chat.send')} title={t('chat.send')}
          disabled={!preview.canSend} onClick={preview.onSend}>
          <SendIcon />
        </button>
      </div>
    </div>
  )
}
