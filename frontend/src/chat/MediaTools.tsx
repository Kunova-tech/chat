import { Suspense, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { lazyPanel } from '../lib/lazyPanel'
import { useDriveActions } from '../api/drive'
import { fileUrl, formatSize, thumbnailUrl } from '../api/files'
import type { Attachment, Message } from '../api/types'
import { formatDateTime } from '../lib/format'
import { canCopyImage, copyImageFrom } from '../snip/imageClipboard'
import { isEditableImage } from '../snip/shapes'
import { Avatar } from '../ui/Avatar'
import {
  ArrowLeftIcon, ArrowUpRightIcon, ClockIcon, CloseIcon, CopyIcon, DownloadIcon, FolderIcon, MaximizeIcon, MinusIcon, MoreIcon, PencilIcon,
  PlayIcon, PlusIcon, ReplyIcon, SendIcon, SmileIcon, SpeakerIcon, TrashIcon,
} from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { useCopiedImage } from './copiedImage'
import { ConvoMenu } from './ConvoMenu'
import { DeleteMessageDialog } from './DeleteMessageDialog'
import { Emoji } from './EmojiImg'
import { EmojiPanel } from './EmojiPanel'
import { ForwardDialog } from './ForwardDialog'
import type { ViewerInfo, ViewerZoom } from './ImageViewer'
import { ChatPeople, isVideoAttachment } from './imageGallery'
import { downloadForEdit, replyToMedia, sendEditedImage, useLiveMessage, type MediaSource } from './mediaSource'
import { displayName } from './names'
import { quickEmojiFor, rememberReaction } from './quickEmoji'
import { useRecentEmoji } from './recentEmoji'
import { MutedGlyph, PipGlyph } from './VideoPlayer'
import { ViewerVideoControls } from './viewerVideoControls'
import { send, toggleReaction } from './sync'

/** 弹窗挂在哪：应用的外框（手机上弹窗的样式跟着 .app-mobile 走），没有（测试里）就是 <body>。
 *  不挂在看图里面：弹窗里的输入框拿到焦点会把看图整个往旁边滚 */
const dialogRoot = () => document.querySelector('.app') ?? document.body

// 图片标注编辑器用到时才下载
const ImageEditor = lazyPanel(() => import('../snip/ImageEditor').then((m) => m.ImageEditor))

/** 手机上看图下面一排点一下就回应的表情（像 Messenger 的 ❤️ 🙏），再多的点「＋」 */
const QUICK = ['👍', '❤️']

/**
 * 看消息里的图，手机和电脑分开（ImageViewer 按 useMobileShell 选）：
 * - 手机（像 Messenger）：顶栏返回、谁什么时候发的、编辑；下面回复框和快捷回应、缩略图、下载 / 转发 + 存网盘 / 删除
 * - 电脑（像 WhatsApp 网页版）：顶栏左边头像、谁、什么时候，右边一排图标（放大缩小、编辑、回复、回应、转发、存网盘、下载、删除、关闭），
 *   左右两边是上一张、下一张，下面只有一排缩略图
 */

/** 谁发的、什么时候、第几张：两种样子都用 */
function useWho(a: Attachment, info: ViewerInfo, source?: MediaSource) {
  const { t, i18n } = useTranslation()
  const people = useContext(ChatPeople)
  const who = !source ? a.fileName
    : source.senderId === people?.meId ? t('chat.viewerYou')
    : people ? displayName(people.members, source.senderId, t) : ''
  const count = info.images.length > 1 ? `${info.index + 1} / ${info.images.length}` : ''
  const when = source ? formatDateTime(source.createdAt, i18n.language) : formatSize(a.size, i18n.language)
  const avatar = source && people ? people.members.get(source.senderId)?.avatarUrl ?? null : null
  return { who, count, when, avatar, people }
}

/** 第几张（读屏念「第 3 个，共 8 个」） */
function Count({ info, count }: { info: ViewerInfo; count: string }) {
  const { t } = useTranslation()
  if (!count) return null
  return <span role="status" aria-label={t('chat.imageCount', { n: info.index + 1, total: info.images.length })}> · {count}</span>
}

/** 一句提示，几秒后自己消失 */
function useNote() {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(null), 3000)
    return () => window.clearTimeout(timer)
  }, [note])
  return [note, setNote] as const
}

/**
 * 编辑这张图：把原图下载下来打开裁剪标注，点「完成」放进这个会话的输入框（引用原消息），关掉看图、打开发图预览写说明再发。
 * 返回 开始编辑、正在下载、编辑器（放到页面里）
 */
function useEditImage(a: Attachment, info: ViewerInfo, source: MediaSource | undefined, onNote: (text: string) => void) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const canEdit = !!source && !isVideoAttachment(a) && isEditableImage(a.mimeType ?? '')
  const start = async () => {
    setLoading(true)
    try {
      setEditing(await downloadForEdit(fileUrl(a.id), a.fileName, a.mimeType))
    } catch {
      onNote(t('chat.editImageFailed'))
    } finally {
      setLoading(false)
    }
  }
  const editor = editing && source && createPortal(
    <Suspense fallback={null}>
      <ImageEditor
        file={editing}
        // 铺满整个窗口，和看大图一样大：像看图换成了编辑，不是再弹一个框
        place="full"
        onClose={() => setEditing(null)}
        onDone={(edited) => {
          setEditing(null)
          if (!sendEditedImage(source, edited)) return onNote(t('chat.tooMany'))
          info.close()
        }}
      />
    </Suspense>,
    dialogRoot(),
  )
  return { canEdit, start: () => void start(), loading, editor }
}

/** 转发这一张、删掉这条（自己发的）的弹窗 */
function MediaDialogs({ a, info, source, message, meId, forwarding, deleting, onForwarded, onClose }: {
  a: Attachment
  info: ViewerInfo
  source?: MediaSource
  message?: Message
  meId?: string
  forwarding: boolean
  deleting: boolean
  onForwarded: (count: number) => void
  onClose: () => void
}) {
  return (
    <>
      {forwarding && source && createPortal(
        <ForwardDialog
          messages={[{ id: source.messageId, seq: source.seq }]}
          attachmentId={a.id}
          onClose={(count) => {
            onClose()
            if (count > 0) onForwarded(count)
          }}
        />,
        dialogRoot(),
      )}
      {deleting && message && meId && createPortal(
        <DeleteMessageDialog messages={[message]} meId={meId} open onClose={onClose} onDone={info.close} />,
        dialogRoot(),
      )}
    </>
  )
}

/** 一排缩略图（点哪张看哪张），换了一张就滚到它在中间 */
function ViewerThumbs({ info }: { info: ViewerInfo }) {
  const { t } = useTranslation()
  const strip = useRef<HTMLUListElement>(null)
  // 只滚这一排自己：scrollIntoView 会连看图整个往旁边滚（画面歪到一边）
  useEffect(() => {
    const list = strip.current
    const on = list?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!list || !on) return
    const left = on.offsetLeft - list.offsetLeft - (list.clientWidth - on.offsetWidth) / 2
    list.scrollTo?.({ left: Math.max(0, left), behavior: 'smooth' })
  }, [info.index])
  if (info.images.length < 2) return null
  return (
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
  )
}

function downloadLabel(a: Attachment, t: ReturnType<typeof useTranslation>['t'], lang: string) {
  return isVideoAttachment(a) ? t('chat.downloadOriginalVideo', { size: formatSize(a.size, lang) }) : t('chat.download')
}

/* ───────────────────────── 手机：像 Messenger ───────────────────────── */

/** 手机顶栏：左边返回，中间谁、什么时候发的、第几张，右边「编辑」 */
export function MessageMediaBar({ attachment: a, info, source }: { attachment: Attachment; info: ViewerInfo; source?: MediaSource }) {
  const { t } = useTranslation()
  const { who, count, when } = useWho(a, info, source)
  const [note, setNote] = useNote()
  const edit = useEditImage(a, info, source, setNote)
  return (
    <>
      <button type="button" className="viewer-round" onClick={info.close} aria-label={t('common.back')} title={t('common.back')} autoFocus>
        <ArrowLeftIcon />
      </button>
      <span className="viewer-who">
        <span className="viewer-who-name name-clip">{who}</span>
        <span className="viewer-who-meta">{when}<Count info={info} count={count} /></span>
      </span>
      {edit.canEdit ? (
        <span className="viewer-pill">
          <button type="button" className="viewer-pill-button" aria-label={t('chat.editImage')} title={t('chat.editImage')}
            disabled={edit.loading} onClick={edit.start}>
            <PencilIcon />
          </button>
        </span>
      ) : <span className="viewer-round-spacer" aria-hidden="true" />}
      {note && <span className="viewer-note" role="status">{note}</span>}
      {edit.editor}
    </>
  )
}

/**
 * 手机下面一块：回复框（直接回复这条，带引用）和点一下就回应的表情，
 * 一排缩略图，最下面 下载 / 转发、存到网盘 / 删除（自己发的）。视频不用这个，用 MessageVideoBar 和 VideoRail
 */
export function MessageMediaFooter({ attachment: a, info, source }: { attachment: Attachment; info: ViewerInfo; source?: MediaSource }) {
  const { t, i18n } = useTranslation()
  const people = useContext(ChatPeople)
  const meId = people?.meId
  const message = useLiveMessage(source)
  const [reply, setReply] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [forwarding, setForwarding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [note, setNote] = useNote()
  const label = downloadLabel(a, t, i18n.language)
  // 长按图片（ImageViewer 发 viewer-hold）：从底下升起 复制图片 / 下载
  const [held, setHeld] = useState(0)
  useEffect(() => {
    const onHold = () => setHeld((n) => n + 1)
    document.addEventListener('viewer-hold', onHold)
    return () => document.removeEventListener('viewer-hold', onHold)
  }, [])
  const closeHeld = () => setHeld(0)
  // 和消息长按的「复制图片」一样：页面里记住这张（输入框上方给「粘贴图片」，局域网地址写不了剪贴板也行），能写剪贴板就也写进去
  const copy = () => {
    closeHeld()
    useCopiedImage.getState().remember(a)
    setNote(t('chat.copiedImage'))
    if (canCopyImage()) void copyImageFrom(fileUrl(a.id))
  }

  const pressed = (emoji: string) => !!meId && !!message?.reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))
  const react = (emoji: string) => {
    if (!message || !meId) return
    useRecentEmoji.getState().use(emoji)
    if (!pressed(emoji)) rememberReaction(emoji)
    void toggleReaction(message, emoji, meId).catch(() => setNote(t('chat.reactFailed')))
  }
  const sendReply = (e: FormEvent) => {
    e.preventDefault()
    const body = reply.trim()
    if (!source || body === '') return
    send(source.conversationId, { body, replyToId: source.messageId, mentionIds: [], mentionsAll: false })
    window.dispatchEvent(new CustomEvent('chat:sent', { detail: source.conversationId }))
    setReply('')
    setNote(t('chat.viewerReplied'))
  }
  const canDelete = !!message && !!meId && message.senderId === meId && message.deletedAt === null

  return (
    <div className="viewer-foot">
      {note && <span className="viewer-toast" role="status">{note}</span>}
      {/* 表情面板开着时，点面板外面任何地方都关掉（这一下不算点画面，不会暂停、换图） */}
      {source && emojiOpen && <div className="viewer-emoji-scrim" aria-hidden="true" onClick={() => setEmojiOpen(false)} />}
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
      <ViewerThumbs info={info} />
      <div className="viewer-actions">
        <a className="viewer-round is-big" href={fileUrl(a.id, true)} download={a.fileName} aria-label={label} title={label}>
          <DownloadIcon />
        </a>
        {source && (
          <span className="viewer-pill is-big">
            <button type="button" className="viewer-pill-button" aria-label={t('chat.forward')} title={t('chat.forward')}
              onClick={() => setForwarding(true)}>
              <ArrowUpRightIcon />
            </button>
            {people && <SaveToDriveButton className="viewer-pill-button" attachmentId={a.id} onNote={setNote} />}
          </span>
        )}
        {canDelete ? (
          <button type="button" className="viewer-round is-big" aria-label={t('chat.delete')} title={t('chat.delete')} onClick={() => setDeleting(true)}>
            <TrashIcon />
          </button>
        ) : <span className="viewer-round-spacer is-big" aria-hidden="true" />}
      </div>
      <MediaDialogs a={a} info={info} source={source} message={message} meId={meId} forwarding={forwarding} deleting={deleting}
        onForwarded={(count) => setNote(t('chat.forwarded', { count }))}
        onClose={() => {
          setForwarding(false)
          setDeleting(false)
        }} />
      {createPortal(
        <Sheet open={held > 0} onClose={closeHeld} side="bottom" label={t('chat.viewerTools')} className="video-menu">
          <button type="button" className="me-row" onClick={copy}>
            <CopyIcon />
            {t('chat.copyImage')}
          </button>
          <a className="me-row" href={fileUrl(a.id, true)} download={a.fileName} onClick={closeHeld}>
            <DownloadIcon />
            {label}
          </a>
        </Sheet>,
        dialogRoot(),
      )}
    </div>
  )
}

/* ───────────────────────── 手机看视频：像 FB Reels / YouTube Shorts ───────────────────────── */

/**
 * 手机看视频的顶栏：左边返回，中间谁、什么时候发的、第几个，右边 ⋯。
 * ⋯ 从底下升起一个列表：播放速度、静音、画中画、全屏、下载原视频、存到网盘、删除（自己发的）
 */
export function MessageVideoBar({ attachment: a, info, source }: { attachment: Attachment; info: ViewerInfo; source?: MediaSource }) {
  const { t, i18n } = useTranslation()
  const { who, count, when, people } = useWho(a, info, source)
  const meId = people?.meId
  const message = useLiveMessage(source)
  const video = useContext(ViewerVideoControls)
  // 菜单开着时是第几次打开（0 是关着）：每点一次 ⋯ 都换一个数，菜单一定重新画、和 Sheet 对上
  const [menu, setMenu] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const [note, setNote] = useNote()
  const canDelete = !!message && !!meId && message.senderId === meId && message.deletedAt === null
  const close = () => setMenu(0)
  /** 点了就关菜单再做 */
  const then = (act: () => void) => () => {
    close()
    act()
  }
  return (
    <>
      <button type="button" className="viewer-round" onClick={info.close} aria-label={t('common.back')} title={t('common.back')} autoFocus>
        <ArrowLeftIcon />
      </button>
      <span className="viewer-who">
        <span className="viewer-who-name name-clip">{who}</span>
        <span className="viewer-who-meta">{when}<Count info={info} count={count} /></span>
      </span>
      <button type="button" className="viewer-round" aria-label={t('chat.videoMore')} title={t('chat.videoMore')} aria-haspopup="dialog"
        aria-expanded={menu > 0} onClick={() => setMenu((n) => n + 1)}>
        <MoreIcon />
      </button>
      {note && <span className="viewer-note" role="status">{note}</span>}
      {createPortal(
        <Sheet open={menu > 0} onClose={close} side="bottom" label={t('chat.videoMore')} className="video-menu">
          {video && (
            // 倍速点了不关：一下下点到想要的那一档
            <button type="button" className="me-row" onClick={video.nextRate}>
              <ClockIcon />
              {t('chat.videoSpeedRow', { rate: video.rate })}
            </button>
          )}
          {video && (
            <button type="button" className="me-row" aria-pressed={video.muted} onClick={then(video.toggleMute)}>
              {video.muted ? <SpeakerIcon /> : <MutedGlyph />}
              {video.muted ? t('chat.videoUnmute') : t('chat.videoMute')}
            </button>
          )}
          {video?.pip && (
            <button type="button" className="me-row" onClick={then(video.pip)}>
              <PipGlyph />
              {t('chat.videoPip')}
            </button>
          )}
          {video?.fullscreen && (
            <button type="button" className="me-row" onClick={then(video.fullscreen)}>
              <MaximizeIcon />
              {t('chat.videoFullscreen')}
            </button>
          )}
          <a className="me-row" href={fileUrl(a.id, true)} download={a.fileName} onClick={close}>
            <DownloadIcon />
            {downloadLabel(a, t, i18n.language)}
          </a>
          {source && people && (
            <SaveToDriveButton className="me-row" attachmentId={a.id} onNote={setNote} onDone={close}>
              {t('drive.saveToDrive')}
            </SaveToDriveButton>
          )}
          {canDelete && (
            <button type="button" className="me-row is-danger" onClick={then(() => setDeleting(true))}>
              <TrashIcon />
              {t('chat.delete')}
            </button>
          )}
        </Sheet>,
        dialogRoot(),
      )}
      <MediaDialogs a={a} info={info} source={source} message={message} meId={meId} forwarding={false} deleting={deleting}
        onForwarded={() => undefined} onClose={() => setDeleting(false)} />
    </>
  )
}

/**
 * 手机看视频右下角一列（像 FB Reels）：回应、回复、转发、静音，图标下面一行小字。
 * 回应打开表情面板；回复在下面拉出一条回复框（发了就收起来）
 */
export function VideoRail({ attachment: a, info, source }: { attachment: Attachment; info: ViewerInfo; source?: MediaSource }) {
  const { t } = useTranslation()
  const people = useContext(ChatPeople)
  const meId = people?.meId
  const message = useLiveMessage(source)
  const video = useContext(ViewerVideoControls)
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [forwarding, setForwarding] = useState(false)
  const [note, setNote] = useNote()

  const pressed = (emoji: string) => !!meId && !!message?.reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))
  const mine = meId ? message?.reactions.find((r) => r.userIds.includes(meId))?.emoji : undefined
  const react = (emoji: string) => {
    if (!message || !meId) return
    useRecentEmoji.getState().use(emoji)
    if (mine !== emoji) rememberReaction(emoji)
    void toggleReaction(message, emoji, meId).catch(() => setNote(t('chat.reactFailed')))
  }
  const sendReply = (e: FormEvent) => {
    e.preventDefault()
    const body = reply.trim()
    if (!source || body === '') return
    send(source.conversationId, { body, replyToId: source.messageId, mentionIds: [], mentionsAll: false })
    window.dispatchEvent(new CustomEvent('chat:sent', { detail: source.conversationId }))
    setReply('')
    setReplying(false)
    setNote(t('chat.viewerReplied'))
  }

  return (
    <div className="viewer-reel">
      {note && <span className="viewer-toast" role="status">{note}</span>}
      {/* 表情面板开着时，点面板外面任何地方都关掉（这一下不算点画面，不会暂停、换图） */}
      {source && emojiOpen && <div className="viewer-emoji-scrim" aria-hidden="true" onClick={() => setEmojiOpen(false)} />}
      {source && emojiOpen && (
        <div className="viewer-emoji">
          <EmojiPanel isPressed={pressed} onPick={(emoji) => {
            react(emoji)
            setEmojiOpen(false)
          }} />
        </div>
      )}
      {source && replying ? (
        <form className="viewer-reply" onSubmit={sendReply}>
          <input
            className="viewer-reply-input"
            value={reply}
            maxLength={4000}
            enterKeyHint="send"
            placeholder={t('chat.viewerReply')}
            aria-label={t('chat.viewerReply')}
            autoFocus
            onChange={(e) => setReply(e.target.value)}
          />
          {reply.trim() !== '' ? (
            <button type="submit" className="viewer-reply-send" aria-label={t('chat.send')} title={t('chat.send')}>
              <SendIcon />
            </button>
          ) : (
            <button type="button" className="viewer-react" aria-label={t('chat.videoReplyCancel')} title={t('chat.videoReplyCancel')}
              onClick={() => setReplying(false)}>
              <CloseIcon />
            </button>
          )}
        </form>
      ) : (
        <div className="viewer-rail">
          {message && meId && (
            <button type="button" className="viewer-rail-button" aria-expanded={emojiOpen} aria-label={t('chat.react')}
              onClick={() => setEmojiOpen((open) => !open)}>
              <span className="viewer-rail-icon">{mine ? <Emoji emoji={mine} /> : <SmileIcon />}</span>
              <span aria-hidden="true">{t('chat.videoReact')}</span>
            </button>
          )}
          {source && (
            <button type="button" className="viewer-rail-button" aria-label={t('chat.viewerReply')} onClick={() => {
              setEmojiOpen(false)
              setReplying(true)
            }}>
              <span className="viewer-rail-icon"><ReplyIcon /></span>
              <span aria-hidden="true">{t('chat.videoReplyShort')}</span>
            </button>
          )}
          {source && (
            <button type="button" className="viewer-rail-button" aria-label={t('chat.forward')} onClick={() => setForwarding(true)}>
              <span className="viewer-rail-icon"><ArrowUpRightIcon /></span>
              <span aria-hidden="true">{t('chat.videoForwardShort')}</span>
            </button>
          )}
          {video && (
            <button type="button" className="viewer-rail-button" aria-pressed={video.muted}
              aria-label={video.muted ? t('chat.videoUnmute') : t('chat.videoMute')} onClick={video.toggleMute}>
              <span className="viewer-rail-icon">{video.muted ? <MutedGlyph /> : <SpeakerIcon />}</span>
              <span aria-hidden="true">{video.muted ? t('chat.videoUnmute') : t('chat.videoMute')}</span>
            </button>
          )}
        </div>
      )}
      <MediaDialogs a={a} info={info} source={source} message={message} meId={meId} forwarding={forwarding} deleting={false}
        onForwarded={(count) => setNote(t('chat.forwarded', { count }))} onClose={() => setForwarding(false)} />
    </div>
  )
}

/* ───────────────────────── 电脑：像 WhatsApp 网页版 ───────────────────────── */

/** 电脑顶栏的一个图标按钮，鼠标停上去有说明 */
function BarButton({ label, onClick, disabled, pressed, expanded, children }: {
  label: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  expanded?: boolean
  children: ReactNode
}) {
  return (
    <button type="button" className="viewer-icon" aria-label={label} title={label} disabled={disabled} aria-pressed={pressed}
      aria-expanded={expanded} onClick={onClick}>
      {children}
    </button>
  )
}

/**
 * 电脑顶栏：左边头像、谁、什么时候（第几张），右边一排图标。
 * 回复：关掉看图，输入框上面引用这条（像 WhatsApp 网页版），不在看图里打字
 */
export function DesktopMediaBar({ attachment: a, info, source, zoom }: {
  attachment: Attachment
  info: ViewerInfo
  source?: MediaSource
  zoom?: ViewerZoom
}) {
  const { t, i18n } = useTranslation()
  const { who, count, when, avatar, people } = useWho(a, info, source)
  const meId = people?.meId
  const message = useLiveMessage(source)
  const [note, setNote] = useNote()
  const edit = useEditImage(a, info, source, setNote)
  const [reacting, setReacting] = useState<'quick' | 'all' | null>(null)
  const [forwarding, setForwarding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const video = isVideoAttachment(a)
  const label = downloadLabel(a, t, i18n.language)
  const canDelete = !!message && !!meId && message.senderId === meId && message.deletedAt === null
  const canReact = !!message && !!meId && message.deletedAt === null

  const reactAnchor = useRef<HTMLSpanElement>(null)
  // 回应的弹出框：点别处收起
  useEffect(() => {
    if (!reacting) return
    const away = (e: PointerEvent) => {
      if (!reactAnchor.current?.contains(e.target as Node)) setReacting(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [reacting])

  // 复制图片：顶栏的按钮、Ctrl+C、右键图片的菜单。剪贴板只认 PNG，下载原图转好再放进去
  const copyable = !video && a.image
  const copy = () => {
    if (!canCopyImage()) return setNote(t('chat.copyImageInsecure'))
    void copyImageFrom(fileUrl(a.id)).then((ok) => setNote(ok ? t('chat.copiedImage') : t('chat.copyImageFailed')))
  }
  const copyRef = useRef(copy)
  useEffect(() => {
    copyRef.current = copy
  })
  // 右键菜单（自己画，桌面版的外壳旧版本右键图片什么都不出）：挂在看图的弹窗里
  const [imageMenu, setImageMenu] = useState<{ x: number; y: number; host: Element } | null>(null)
  useEffect(() => {
    if (!copyable) return
    const onMenu = (e: MouseEvent) => {
      const img = (e.target as Element).closest?.('.viewer-slide.is-current img')
      const host = img?.closest('dialog.viewer')
      if (!img || !host) return
      e.preventDefault()
      setImageMenu({ x: e.clientX, y: e.clientY, host })
    }
    document.addEventListener('contextmenu', onMenu)
    return () => document.removeEventListener('contextmenu', onMenu)
  }, [copyable])
  useEffect(() => {
    if (!copyable) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'c' || e.shiftKey || e.altKey) return
      const target = e.target as HTMLElement
      // 只管看图自己：回复框里、选中了文字、看图里打开的编辑器，都按原来的复制
      if (!target.closest?.('dialog.viewer') || ['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable) return
      if (window.getSelection()?.toString()) return
      e.preventDefault()
      copyRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [copyable])

  const pressed = (emoji: string) => !!meId && !!message?.reactions.some((r) => r.emoji === emoji && r.userIds.includes(meId))
  const react = (emoji: string) => {
    setReacting(null)
    if (!message || !meId) return
    useRecentEmoji.getState().use(emoji)
    if (!pressed(emoji)) rememberReaction(emoji)
    void toggleReaction(message, emoji, meId).catch(() => setNote(t('chat.reactFailed')))
  }

  return (
    <>
      <span className="viewer-sender">
        {source && people && <Avatar name={who} seed={source.senderId} src={avatar} size={40} />}
        <span className="viewer-sender-text">
          <span className="viewer-who-name name-clip">{who}</span>
          <span className="viewer-who-meta">{when}<Count info={info} count={count} /></span>
        </span>
      </span>
      <span className="viewer-icons" role="toolbar" aria-label={t('chat.viewerTools')}>
        {zoom && !video && (
          <>
            <BarButton label={t('chat.zoomOut')} disabled={zoom.scale <= 1} onClick={() => zoom.by(1 / 1.5)}>
              <MinusIcon />
            </BarButton>
            <BarButton label={t('chat.zoomIn')} disabled={zoom.scale >= zoom.max} onClick={() => zoom.by(1.5)}>
              <PlusIcon />
            </BarButton>
            <span className="viewer-icons-gap" aria-hidden="true" />
          </>
        )}
        {edit.canEdit && (
          <BarButton label={t('chat.editImage')} disabled={edit.loading} onClick={edit.start}>
            <PencilIcon />
          </BarButton>
        )}
        {source && message && message.deletedAt === null && (
          <BarButton label={t('chat.reply')} onClick={() => {
            replyToMedia(source, message)
            info.close()
          }}>
            <ReplyIcon />
          </BarButton>
        )}
        {canReact && (
          <span ref={reactAnchor} className="viewer-react-anchor">
            <BarButton label={t('chat.react')} expanded={reacting !== null} onClick={() => setReacting((r) => (r ? null : 'quick'))}>
              <SmileIcon />
            </BarButton>
            {reacting === 'quick' && (
              <span className="viewer-react-pop" role="group" aria-label={t('chat.react')}>
                {(message ? quickEmojiFor(message, meId) : []).map((emoji) => (
                  <button key={emoji} type="button" className="viewer-react" aria-pressed={pressed(emoji)}
                    aria-label={t('chat.reactWith', { emoji })} title={t('chat.reactWith', { emoji })} onClick={() => react(emoji)}>
                    <Emoji emoji={emoji} />
                  </button>
                ))}
                <button type="button" className="viewer-react" aria-label={t('chat.moreEmoji')} title={t('chat.moreEmoji')}
                  onClick={() => setReacting('all')}>
                  <PlusIcon />
                </button>
              </span>
            )}
            {reacting === 'all' && (
              <span className="viewer-react-pop is-panel">
                <EmojiPanel isPressed={pressed} focusSearch onPick={react} />
              </span>
            )}
          </span>
        )}
        {source && (
          <BarButton label={t('chat.forward')} onClick={() => setForwarding(true)}>
            <ArrowUpRightIcon />
          </BarButton>
        )}
        {source && people && <SaveToDriveButton className="viewer-icon" attachmentId={a.id} onNote={setNote} />}
        {copyable && (
          <BarButton label={t('chat.copyImage')} onClick={copy}>
            <CopyIcon />
          </BarButton>
        )}
        <a className="viewer-icon" href={fileUrl(a.id, true)} download={a.fileName} aria-label={label} title={label}>
          <DownloadIcon />
        </a>
        {canDelete && (
          <BarButton label={t('chat.delete')} onClick={() => setDeleting(true)}>
            <TrashIcon />
          </BarButton>
        )}
        <span className="viewer-icons-gap" aria-hidden="true" />
        <button type="button" className="viewer-icon" onClick={info.close} aria-label={t('common.close')} title={t('common.close')} autoFocus>
          <CloseIcon />
        </button>
      </span>
      {note && <span className="viewer-note" role="status">{note}</span>}
      {imageMenu && copyable && (
        <ConvoMenu x={imageMenu.x} y={imageMenu.y} container={imageMenu.host} label={t('chat.viewerTools')}
          onClose={() => setImageMenu(null)}
          items={[
            { key: 'copy', label: t('chat.copyImage'), icon: <CopyIcon />, onSelect: copy },
            { key: 'download', label, icon: <DownloadIcon />, onSelect: () => {
              const link = document.createElement('a')
              link.href = fileUrl(a.id, true)
              link.download = a.fileName
              link.click()
            } },
          ]} />
      )}
      {edit.editor}
      <MediaDialogs a={a} info={info} source={source} message={message} meId={meId} forwarding={forwarding} deleting={deleting}
        onForwarded={(count) => setNote(t('chat.forwarded', { count }))}
        onClose={() => {
          setForwarding(false)
          setDeleting(false)
        }} />
    </>
  )
}

/** 电脑下面一块：只有一排缩略图（像 WhatsApp 网页版），上面一条细线 */
export function DesktopMediaFooter({ info }: { info: ViewerInfo }) {
  if (info.images.length < 2) return null
  return (
    <div className="viewer-foot is-desktop">
      <ViewerThumbs info={info} />
    </div>
  )
}

/** 存到「我的文件」（个人网盘）：存好、没存上都说一句 */
/** 存到网盘：只有图标（children 没给），或者图标加一行字（视频 ⋯ 菜单里的一行，点了 onDone 关菜单） */
function SaveToDriveButton({ attachmentId, onNote, className, children, onDone }: {
  attachmentId: string
  onNote: (text: string) => void
  className: string
  children?: ReactNode
  onDone?: () => void
}) {
  const { t } = useTranslation()
  const { saveAttachment } = useDriveActions()
  return (
    <button type="button" className={className} aria-label={children ? undefined : t('drive.saveToDrive')}
      title={children ? undefined : t('drive.saveToDrive')} disabled={saveAttachment.isPending}
      onClick={() => {
        onDone?.()
        saveAttachment.mutate({ attachmentId }, {
          onSuccess: () => onNote(t('drive.savedToDrive')),
          onError: () => onNote(t('chat.viewerSaveFailed')),
        })
      }}>
      <FolderIcon />
      {children}
    </button>
  )
}
