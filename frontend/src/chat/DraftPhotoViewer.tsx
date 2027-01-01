import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Attachment } from '../api/types'
import { isEditableImage, type Tool } from '../snip/shapes'
import { TOOLS } from '../snip/tools'
import { CloseIcon, PencilIcon, PlusIcon, ScissorsIcon, ArrowUpIcon, SmileIcon, TrashIcon } from '../ui/icons'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useBackClose } from '../native/backStack'
import { isPhotoDraft, type AttachmentDraft } from './attachmentDrafts'
import type { Captions } from './captions'
import { EmojiPanel } from './EmojiPanel'
import { useConvoBounds } from './chatPane'
import { ImageViewer, type ViewerInfo } from './ImageViewer'
import { MentionList } from './MentionList'
import { mentionQuery, type Suggestion } from './mentions'
import { MAX_MESSAGE_CHARS } from './messageLimit'

// 输入框里还没发的照片：整屏看、放大看细节，用的是看大图那一套（双指、滚轮放大，双击放大还原，放大后拖着看，左右翻，下拉关闭）。
// 图片是选文件时就有的本地预览（blob:），不用等上传完；这里不新建地址，什么时候释放还是 attachmentDrafts 管

/** 草稿当成看大图认得的附件，id 用草稿的 key；有本地预览的视频当视频放 */
const asAttachment = (d: AttachmentDraft): Attachment => ({
  id: d.key, fileName: d.name, mimeType: d.type, size: d.size, width: null, height: null, image: isPhotoDraft(d), thumbnail: false,
})

/** 发图预览（像 WhatsApp）：下面是回复哪条、说明框、缩略图和发送 */
export interface SendPreview {
  /** 每张各写各的说明（草稿的 key → 字），见 captions.ts */
  captions: Captions
  onCaption: (key: string, text: string) => void
  /** 在这张的说明最后加一个表情 */
  onEmoji: (key: string, emoji: string) => void
  /** 说明里打 @：后面打了这些字能选谁；选好了告诉输入框，发送时才算 @ 了他 */
  suggest: (typed: string) => Suggestion[]
  onMention: (s: Suggestion) => void
  onRemove: (key: string) => void
  /** 再加几张（关掉预览、打开选图，选好回到预览） */
  onAdd?: () => void
  /** 预览开着时 Ctrl+V 粘贴的图片、文件：接着加进来（像 WhatsApp 网页版），加好翻到新的那张 */
  onPasteFiles?: (files: File[]) => void
  onSend: () => void
  canSend: boolean
  /** 电脑上回车发送（Shift+回车换行）；手机上回车换行 */
  enterSends: boolean
  /** 打开时光标就在说明框里，贴完图能直接打字；手机上不放（会弹键盘），焦点先在关闭上 */
  focusCaption: boolean
  /** 发送键那一排的选项（「原图」） */
  options?: ReactNode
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
  // 粘贴：焦点在哪（说明框、关闭键、哪都不在）都接。剪贴板里有字（说明框里粘贴文字）照常粘字
  const onPasteFiles = preview?.onPasteFiles
  useEffect(() => {
    if (!onPasteFiles) return
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData
      if (e.defaultPrevented || !data) return
      const pasted = [...data.files]
      if (pasted.length === 0 || data.types.includes('text/plain')) return
      e.preventDefault()
      onPasteFiles(pasted)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [onPasteFiles])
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
          bar: <PreviewBar attachment={a} onClose={info.close} onEdit={onEdit} onRemove={preview.onRemove} focusClose={!preview.focusCaption} />,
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


function PreviewBar({ attachment: a, onClose, onEdit, onRemove, focusClose }: {
  attachment: Attachment
  /** 焦点先放在关闭上（没放进说明框时） */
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

/** 刚打开的这一会儿点发送不算：连点两下打开预览时，第二下可能正好落在发送键上，没看清就发了（Windows 的双击默认是半秒以内） */
const JUST_OPENED_MS = 500

function PreviewFooter({ drafts, info, preview }: { drafts: AttachmentDraft[]; info: ViewerInfo; preview: SendPreview }) {
  const { t } = useTranslation()
  const [openedAt] = useState(() => performance.now())
  const [emojiOpen, setEmojiOpen] = useState(false)
  // 电脑上像 WhatsApp 网页版：最下面一整条横线，缩略图在中间，发送键在右下角
  const mobile = useMobileShell()
  const current = drafts[info.index]?.key ?? ''
  const caption = preview.captions[current] ?? ''
  // 电脑上翻到另一张（点缩略图、两边的按钮、粘了新的）：光标跟着回到说明框，直接写这张的
  const box = useRef<HTMLTextAreaElement>(null)
  const keepFocus = preview.focusCaption
  const shownBefore = useRef(current)
  useEffect(() => {
    if (shownBefore.current === current) return
    shownBefore.current = current
    const el = box.current
    if (!keepFocus || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [current, keepFocus])
  // 说明里打 @ 选人，和输入框里一样。光标、关掉的名单都记着是哪张的，翻到别的图就不算了
  const [caret, setCaret] = useState({ key: current, at: caption.length })
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState<{ key: string; start: number } | null>(null)
  const listId = useId()
  const list = useRef<HTMLUListElement>(null)
  const query = caret.key === current ? mentionQuery(caption, caret.at) : null
  const suggestions = query && !(dismissed?.key === current && dismissed.start === query.start) ? preview.suggest(query.query) : []
  const showList = suggestions.length > 0
  const closeList = () => query && setDismissed({ key: current, start: query.start })
  useBackClose(showList, closeList, list)
  // 选好人以后光标放到名字后面：等新的字画进说明框再放
  const caretAfter = useRef<number | null>(null)
  useLayoutEffect(() => {
    const at = caretAfter.current
    if (at === null) return
    caretAfter.current = null
    box.current?.setSelectionRange(at, at)
  })
  const choose = (s: Suggestion) => {
    if (!query) return
    const before = `${caption.slice(0, query.start)}${s.label} `
    preview.onMention(s)
    preview.onCaption(current, before + caption.slice(caret.at))
    setCaret({ key: current, at: before.length })
    caretAfter.current = before.length
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 中文输入法选字时按键是给输入法的
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (showList) {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (step !== 0) setHighlight((h) => (h + step + suggestions.length) % suggestions.length)
      else if (e.key === 'Enter' || e.key === 'Tab') choose(suggestions[Math.min(highlight, suggestions.length - 1)])
      // 只收起名单，不关预览
      else if (e.key === 'Escape') closeList()
      else return
      e.preventDefault()
      return
    }
    if (!preview.enterSends || e.key !== 'Enter' || e.shiftKey) return
    e.preventDefault()
    // 按着回车不放（用键盘点开预览的那一下还没松）：不能没看清就发了
    if (preview.canSend && !e.repeat) preview.onSend()
  }
  return (
    <div className={`send-preview${mobile ? '' : ' is-desktop'}`}>
      {emojiOpen && (
        <div className="viewer-emoji">
          <EmojiPanel onPick={(emoji) => preview.onEmoji(current, emoji)} />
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
        {showList && (
          <MentionList ref={list} id={listId} suggestions={suggestions} highlight={highlight} onHighlight={setHighlight} onChoose={choose} />
        )}
        <textarea
          ref={box}
          className="send-preview-caption"
          rows={1}
          value={caption}
          placeholder={t(drafts.length > 1 ? 'chat.addCaptionThis' : 'chat.addCaption')}
          aria-label={t('chat.addCaption')}
          maxLength={MAX_MESSAGE_CHARS}
          // 焦点由看图打开弹窗之后来放
          data-autofocus={preview.focusCaption || undefined}
          aria-autocomplete="list"
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList ? `${listId}-${highlight}` : undefined}
          onChange={(e) => {
            setCaret({ key: current, at: e.target.selectionStart })
            setHighlight(0)
            setDismissed(null)
            preview.onCaption(current, e.target.value)
          }}
          onSelect={(e) => {
            // 刚选了人、新的字还没画进来：这时读到的是旧光标，不算
            if (caretAfter.current === null) setCaret({ key: current, at: e.currentTarget.selectionStart })
          }}
          onBlur={closeList}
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
                aria-label={t(isPhotoDraft(d) ? 'chat.openImage' : 'chat.openVideo', { name: d.name })}
                aria-description={preview.captions[d.key]?.trim() || undefined} onClick={() => info.show(d.key)}>
                {isPhotoDraft(d) ? <img src={d.previewUrl ?? undefined} alt="" draggable={false} />
                  : <video src={d.previewUrl ?? undefined} muted playsInline preload="metadata" />}
                {/* 写了说明的角上有个小标记，看得出哪几张写过 */}
                {preview.captions[d.key]?.trim() && <span className="send-preview-thumb-note" aria-hidden="true" />}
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
        {preview.options}
        <button type="button" className="send-preview-send" aria-label={t('chat.send')} title={t('chat.send')}
          disabled={!preview.canSend}
          onClick={(e) => {
            // 键盘按的 detail 是 0，不挡
            if (e.detail === 0 || e.timeStamp - openedAt > JUST_OPENED_MS) preview.onSend()
          }}>
          <ArrowUpIcon />
        </button>
      </div>
    </div>
  )
}
