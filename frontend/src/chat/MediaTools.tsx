import { lazy, Suspense, useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useDriveActions } from '../api/drive'
import { fileUrl, formatSize, thumbnailUrl } from '../api/files'
import type { Attachment } from '../api/types'
import { formatDateTime } from '../lib/format'
import { isEditableImage } from '../snip/shapes'
import {
  ArrowLeftIcon, ArrowUpRightIcon, DownloadIcon, FolderIcon, PencilIcon, PlayIcon, PlusIcon, SendIcon, TrashIcon,
} from '../ui/icons'
import { DeleteMessageDialog } from './DeleteMessageDialog'
import { Emoji } from './EmojiImg'
import { EmojiPanel } from './EmojiPanel'
import { ForwardDialog } from './ForwardDialog'
import type { ViewerInfo } from './ImageViewer'
import { ChatPeople, isVideoAttachment } from './imageGallery'
import { sendEditedImage, type MediaSource } from './mediaSource'
import { useMessageStore } from './messageStore'
import { displayName } from './names'
import { useRecentEmoji } from './recentEmoji'
import { send, toggleReaction } from './sync'

/** 弹窗挂在哪：应用的外框（手机上弹窗的样式跟着 .app-mobile 走），没有（测试里）就是 <body>。
 *  不挂在看图里面：弹窗里的输入框拿到焦点会把看图整个往旁边滚 */
const dialogRoot = () => document.querySelector('.app') ?? document.body

// 图片标注编辑器用到时才下载
const ImageEditor = lazy(() => import('../snip/ImageEditor').then((m) => ({ default: m.ImageEditor })))

/** 看图下面一排点一下就回应的表情（像 Messenger 的 ❤️ 🙏），再多的点「＋」 */
const QUICK = ['👍', '❤️']

/**
 * 看消息里的图（像 Messenger）的顶栏：左边返回，中间谁、什么时候发的、第几张，右边「编辑」。
 * 编辑：把原图下载下来打开裁剪标注，点「完成」放进这个会话的输入框（引用原消息），关掉看图、打开发图预览写说明再发
 */
export function MessageMediaBar({ attachment: a, info, source }: { attachment: Attachment; info: ViewerInfo; source?: MediaSource }) {
  const { t, i18n } = useTranslation()
  const people = useContext(ChatPeople)
  const [editing, setEditing] = useState<File | null>(null)
  const [note, setNote] = useState<'loading' | 'failed' | 'full' | null>(null)
  const canEdit = !!source && !isVideoAttachment(a) && isEditableImage(a.mimeType ?? '')
  const who = !source ? a.fileName
    : source.senderId === people?.meId ? t('chat.viewerYou')
    : people ? displayName(people.members, source.senderId, t) : ''
  const count = info.images.length > 1 ? `${info.index + 1} / ${info.images.length}` : ''
  const meta = [source ? formatDateTime(source.createdAt, i18n.language) : formatSize(a.size, i18n.language), count].filter(Boolean)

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

  return (
    <>
      <button type="button" className="viewer-round" onClick={info.close} aria-label={t('common.back')} title={t('common.back')} autoFocus>
        <ArrowLeftIcon />
      </button>
      <span className="viewer-who">
        <span className="viewer-who-name name-clip">{who}</span>
        <span className="viewer-who-meta">
          {meta[0]}
          {count && <span role="status" aria-label={t('chat.imageCount', { n: info.index + 1, total: info.images.length })}> · {count}</span>}
        </span>
      </span>
      {canEdit ? (
        <span className="viewer-pill">
          <button type="button" className="viewer-pill-button" aria-label={t('chat.editImage')} title={t('chat.editImage')}
            disabled={note === 'loading'} onClick={() => void startEdit()}>
            <PencilIcon />
          </button>
        </span>
      ) : <span className="viewer-round-spacer" aria-hidden="true" />}
      {(note === 'failed' || note === 'full') && (
        <span className="viewer-note" role="status">{t(note === 'full' ? 'chat.tooMany' : 'chat.editImageFailed')}</span>
      )}
      {editing && source && createPortal(
        <Suspense fallback={null}>
          <ImageEditor
            file={editing}
            onClose={() => setEditing(null)}
            onDone={(edited) => {
              setEditing(null)
              if (!sendEditedImage(source, edited)) return setNote('full')
              info.close()
            }}
          />
        </Suspense>,
        dialogRoot(),
      )}
    </>
  )
}

/**
 * 看消息里的图（像 Messenger）的下面一块：回复框（直接回复这条，带引用）和点一下就回应的表情，
 * 一排缩略图（点哪张看哪张），最下面 下载 / 转发、存到网盘 / 删除（自己发的）
 */
export function MessageMediaFooter({ attachment: a, info, source }: { attachment: Attachment; info: ViewerInfo; source?: MediaSource }) {
  const { t, i18n } = useTranslation()
  const people = useContext(ChatPeople)
  const meId = people?.meId
  const live = useMessageStore((s) => (source ? s.byConversation[source.conversationId]?.messages.find((m) => m.id === source.messageId) : undefined))
  const message = live ?? source?.message
  const [reply, setReply] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [forwarding, setForwarding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [note, setNote] = useState<{ text: string } | null>(null)
  const strip = useRef<HTMLUListElement>(null)
  const video = isVideoAttachment(a)
  const downloadLabel = video ? t('chat.downloadOriginalVideo', { size: formatSize(a.size, i18n.language) }) : t('chat.download')

  // 一句提示几秒后自己消失
  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(null), 3000)
    return () => window.clearTimeout(timer)
  }, [note])
  // 换了一张：缩略图那排滚到它在中间。只滚这一排自己：scrollIntoView 会连看图整个往旁边滚（画面歪到一边）
  useEffect(() => {
    const list = strip.current
    const on = list?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!list || !on) return
    const left = on.offsetLeft - list.offsetLeft - (list.clientWidth - on.offsetWidth) / 2
    list.scrollTo?.({ left: Math.max(0, left), behavior: 'smooth' })
  }, [info.index])

  const pressed = (emoji: string) => !!meId && !!message?.reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))
  const react = (emoji: string) => {
    if (!message || !meId) return
    useRecentEmoji.getState().use(emoji)
    void toggleReaction(message, emoji, meId).catch(() => setNote({ text: t('chat.reactFailed') }))
  }
  const sendReply = (e: FormEvent) => {
    e.preventDefault()
    const body = reply.trim()
    if (!source || body === '') return
    send(source.conversationId, { body, replyToId: source.messageId, mentionIds: [], mentionsAll: false })
    window.dispatchEvent(new CustomEvent('chat:sent', { detail: source.conversationId }))
    setReply('')
    setNote({ text: t('chat.viewerReplied') })
  }
  const canDelete = !!message && !!meId && message.senderId === meId && message.deletedAt === null

  return (
    <div className="viewer-foot">
      {note && <span className="viewer-toast" role="status">{note.text}</span>}
      {source && emojiOpen && (
        <div className="viewer-emoji">
          <EmojiPanel isPressed={pressed} onPick={(emoji) => {
            react(emoji)
            setEmojiOpen(false)
          }} />
        </div>
      )}
      {source && (
        <form className="viewer-reply" onSubmit={sendReply}>
          <input
            className="viewer-reply-input"
            value={reply}
            maxLength={4000}
            enterKeyHint="send"
            placeholder={t('chat.viewerReply')}
            aria-label={t('chat.viewerReply')}
            onChange={(e) => setReply(e.target.value)}
          />
          {reply.trim() !== '' ? (
            <button type="submit" className="viewer-reply-send" aria-label={t('chat.send')} title={t('chat.send')}>
              <SendIcon />
            </button>
          ) : message && meId && (
            <>
              {QUICK.map((emoji) => (
                <button key={emoji} type="button" className="viewer-react" aria-pressed={pressed(emoji)}
                  aria-label={t('chat.reactWith', { emoji })} title={t('chat.reactWith', { emoji })} onClick={() => react(emoji)}>
                  <Emoji emoji={emoji} />
                </button>
              ))}
              <button type="button" className="viewer-react" aria-expanded={emojiOpen} aria-label={t('chat.react')} title={t('chat.react')}
                onClick={() => setEmojiOpen((open) => !open)}>
                <PlusIcon />
              </button>
            </>
          )}
        </form>
      )}
      {info.images.length > 1 && (
        <ul ref={strip} className="viewer-thumbs" aria-label={t('chat.viewerThumbs')}>
          {info.images.map((x, i) => (
            <li key={x.id}>
              <button type="button" className="viewer-thumb" aria-pressed={i === info.index}
                aria-label={t(isVideoAttachment(x) ? 'chat.openVideo' : 'chat.openImage', { name: x.fileName })} onClick={() => info.show(x.id)}>
                {x.image || x.thumbnail ? <img src={x.thumbnail ? thumbnailUrl(x.id) : fileUrl(x.id)} alt="" loading="lazy" draggable={false} />
                  : <PlayIcon />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="viewer-actions">
        <a className="viewer-round is-big" href={fileUrl(a.id, true)} download={a.fileName} aria-label={downloadLabel} title={downloadLabel}>
          <DownloadIcon />
        </a>
        {source && (
          <span className="viewer-pill is-big">
            <button type="button" className="viewer-pill-button" aria-label={t('chat.forward')} title={t('chat.forward')}
              onClick={() => setForwarding(true)}>
              <ArrowUpRightIcon />
            </button>
            {people && <SaveToDriveButton attachmentId={a.id} onNote={(text) => setNote({ text })} />}
          </span>
        )}
        {canDelete ? (
          <button type="button" className="viewer-round is-big" aria-label={t('chat.delete')} title={t('chat.delete')} onClick={() => setDeleting(true)}>
            <TrashIcon />
          </button>
        ) : <span className="viewer-round-spacer is-big" aria-hidden="true" />}
      </div>
      {forwarding && source && createPortal(
        <ForwardDialog
          messages={[{ id: source.messageId, seq: source.seq }]}
          attachmentId={a.id}
          onClose={(count) => {
            setForwarding(false)
            if (count > 0) setNote({ text: t('chat.forwarded', { count }) })
          }}
        />,
        dialogRoot(),
      )}
      {deleting && message && meId && createPortal(
        <DeleteMessageDialog messages={[message]} meId={meId} open onClose={() => setDeleting(false)} onDone={info.close} />,
        dialogRoot(),
      )}
    </div>
  )
}

/** 存到「我的文件」（个人网盘）：存好、没存上都在下面一块上面说一句 */
function SaveToDriveButton({ attachmentId, onNote }: { attachmentId: string; onNote: (text: string) => void }) {
  const { t } = useTranslation()
  const { saveAttachment } = useDriveActions()
  return (
    <button type="button" className="viewer-pill-button" aria-label={t('drive.saveToDrive')} title={t('drive.saveToDrive')}
      disabled={saveAttachment.isPending}
      onClick={() => saveAttachment.mutate({ attachmentId }, {
        onSuccess: () => onNote(t('drive.savedToDrive')),
        onError: () => onNote(t('chat.viewerSaveFailed')),
      })}>
      <FolderIcon />
    </button>
  )
}
