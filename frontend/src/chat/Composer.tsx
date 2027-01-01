import {
  Fragment, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties,
  type KeyboardEvent, type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { UNSAFE_LocationContext, UNSAFE_NavigationContext } from 'react-router'
import { lazyPanel } from '../lib/lazyPanel'
import { useMe } from '../api/account'
import { ApiError } from '../api/client'
import { fileUrl, formatSize, MAX_FILE_BYTES, MAX_FILES, MAX_GALLERY_BYTES, thumbnailUrl, uploadFile } from '../api/files'
import type { Conversation, Message, StickerInfo } from '../api/types'
import { errorMessage } from '../lib/errors'
import {
  BackspaceIcon, MaximizeIcon, MinimizeIcon, ChevronLeftIcon, ChevronUpIcon, LockOpenIcon, CalendarPlusIcon, CameraIcon, CheckIcon, CloseIcon, FileIcon, GalleryIcon, MicIcon, PaperclipIcon, PencilIcon, PlusIcon, ScissorsIcon,
  SearchIcon, ArrowUpIcon, SmileIcon, StickerIcon, KeyboardIcon, TrashIcon, UndoIcon, VideoIcon, CopyIcon, FileTextIcon, SlidesIcon, TableIcon, UploadIcon,
} from '../ui/icons'
import { canReadImage, readImage } from '../snip/imageClipboard'
import { Sheet } from '../ui/Sheet'
import { isNativeApp, native } from '../native/bridge'
import { nativeInfo, useNativeInfo } from '../native/nativeInfo'
import { useBackClose } from '../native/backStack'
import { stopEdit, useEditDraft } from './editDraft'
import { mentionAllIn, OLD_MENTION_ALL_LABELS } from './messageFormat'
import { CameraDialog } from './CameraDialog'
import { captionsOf, mergeCaptions, splitByCaption, type Captions } from './captions'
import type { Clip } from './clipRecorder'
import { roundSupport } from './roundSupport'
import { GalleryPanel } from './GalleryPanel'
import { hasGallery } from '../native/gallery'
import { hasGallerySheet, openGallerySheet } from '../native/gallerySheet'
import type { ShellFile } from '../native/shellUpload'
import { EventDialog } from '../calendar/EventDialog'
import { useRecentStickers } from './recentStickers'
import { stickerLabel } from './stickerText'
import { attachmentLabel, quoteThumbUrl } from './quoteMedia'
import { StickerPanel } from './StickerPanel'
import { ComposerEmojiPanel, EmojiMirror } from './ComposerEmoji'
import { hasEmojiImage } from './emojiImage'
import { useRecentEmoji } from './recentEmoji'
import { useVoiceRecording, type VoiceProblem } from './useVoiceRecording'
import { formatClock, MIN_VOICE_MS, voiceFileName, voiceSupport, type Recording } from './voice'
import {
  addFiles, draftFile, hasCompressedCopy, isPhotoDraft, isShownQueued, isVideoDraft, removeDraft, replaceDraftFile, retryUpload, sendDrafts,
  setVideoEdit, takeBackQueued,
  useAttachmentDrafts, type AttachmentDraft, type QueuedSend,
} from './attachmentDrafts'
import { desktop } from '../desktop/bridge'
import { captureScreen, captureSupport, screenshotName } from '../snip/captureWeb'
import { isMac } from '../lib/mac'
import { mainlyMouse } from '../lib/pointer'
import { usePendingShot } from '../snip/pendingShot'
import { isEditableImage, type Tool } from '../snip/shapes'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { PasteCopiedImage } from './PasteCopiedImage'
import { ComposerLinkPreview } from './LinkCard'
import { useLinkPreviewDraft } from './linkPreviewDraft'
import { currentPlatform } from '../calls/mediaErrors'
import { avatarOf, conversationTitle, displayName, type MemberMap } from './names'
import { useMessageStore } from './messageStore'
import { useReplyDraft } from './replyDraft'
import { useFileQuoteDraft } from './fileQuoteDraft'
import { useWorkCardDraft } from '../work/workCard'
import { WorkCardView } from '../work/WorkCardView'
import { FileOpener, quotePlace } from './openFile'
import { ConvoMenu } from './ConvoMenu'
import { FileBadgeIcon } from '../files/parts'
import { NEW_FILE_KINDS, NEW_FILE_TYPE, useCanCreateFiles, type NewFileKind } from '../files/newFile'
import { NewFileDialog } from '../files/NewFileDialog'
import { edit, send } from './sync'
import { textDrafts as drafts } from './textDrafts'
import { reportTyping } from './typing'
import { DraftPhotoViewer } from './DraftPhotoViewer'
import { KeepOriginal } from './KeepOriginal'
import { MentionList } from './MentionList'
import { mentionQuery, type Suggestion } from './mentions'
import { MAX_MESSAGE_CHARS } from './messageLimit'
import { InChatPane } from './InChatPane'
import { useSendPreviewRequest } from './mediaSource'
import { DraftVideoPreview, DraftVideoThumb } from './DraftVideo'
import {
  IMAGE_MARK, alignMarks, bodyToSend, isInlineImage, marksBefore, plainText, removeMark, withoutMarks,
} from './inlineImages'

// 图片标注编辑器用到时才下载
const ImageEditor = lazyPanel(() => import('../snip/ImageEditor').then((m) => m.ImageEditor))
// 发之前剪视频，也是用到时才下载
const VideoEditor = lazyPanel(() => import('./VideoEditor').then((m) => m.VideoEditor))

const NEW_FILE_ICONS: Record<NewFileKind, ReactNode> = { xlsx: <TableIcon />, docx: <FileTextIcon />, pptx: <SlidesIcon /> }

const MAX = MAX_MESSAGE_CHARS
const MAX_SUGGESTIONS = 8
const NO_FILES: AttachmentDraft[] = []
const NO_QUEUE: QueuedSend[] = []

interface Props {
  conversation: Conversation
  members: MemberMap
  placeholder: string
  autoFocus?: boolean
}

/** 最后一个「字」：👍🏽、👨‍👩‍👧 这样几段拼成的表情算一个（退格一次删掉整个） */
function lastGrapheme(text: string) {
  if (typeof Intl.Segmenter === 'function') {
    let last = ''
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) last = segment
    return last
  }
  return Array.from(text).at(-1) ?? ''
}

export function Composer({ conversation: c, members, placeholder, autoFocus = true }: Props) {
  const { t, i18n } = useTranslation()
  // 手机上不显示「回车发送…」那一行（手机键盘没有回车换行的说法）；字数、上传这些提示还是要显示
  const mobile = useMobileShell()
  // 手机（手机外框或安卓 App）上键盘的回车只换行，点发送按钮才发：手机键盘没有 Shift，回车发送就没法分行
  const enterIsNewLine = mobile || isNativeApp
  // 窗口拉窄了的电脑：外框是手机的，但有真键盘，光标放进输入框不会弹出一个来
  const narrowPc = mobile && !isNativeApp && mainlyMouse()
  const me = useMe().data!
  const draftKey = c.id
  const [typed, setText] = useState(() => {
    // 正在编辑（切回来、刷新后也是）：框里是改到一半的字，没改过就是原文
    const editing = useEditDraft.getState()
    const m = editing.byConversation[c.id]
    return m ? (editing.texts[c.id] ?? m.body) : (drafts.get(draftKey) ?? '')
  })
  // 正在编辑的消息：输入框里是它的内容，发送按钮变成保存；没发的草稿先放一边，编辑完回来
  const editingMsg = useEditDraft((s) => s.byConversation[c.id])
  const files = useAttachmentDrafts((s) => s.byConversation[c.id]) ?? NO_FILES
  // 电脑上图片（常见的几种）放在输入框里的字中间预览；别的文件还是输入框上方的一张张卡片。
  // 手机上屏幕小，图片夹在字里会把输入框撑得很高：图片缩成小方块排在输入框上面一排（像 Telegram），字框里只有字
  const inlineOf = (list: AttachmentDraft[]) => (mobile ? [] : list.filter((f) => isInlineImage(f.type)))
  const inlineDrafts = inlineOf(files)
  // 手机上有本地预览的视频也排进这一排（第一帧当封面，点了先看一遍）；电脑上视频是一张卡片，缩略图点了也能先看
  const inPhotoRow = (f: AttachmentDraft) => mobile && (isInlineImage(f.type) || isVideoDraft(f))
  const photoTiles = mobile ? files.filter(inPhotoRow) : NO_FILES
  const fileChips = files.filter((f) => !isInlineImage(f.type) && !inPhotoRow(f))
  // 发之前能整屏放大看的照片，按屏幕上的顺序（手机那排、卡片、字中间的图）：点开一张能左右翻到别的
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 上面三排都是从 files 和 mobile 算出来的
  const photos = useMemo(() => [...photoTiles, ...fileChips, ...inlineDrafts].filter(isPhotoDraft), [files, mobile])
  // 图片位置和图片张数对不上时（拖进来的图、截图加在最后）按张数补齐：少的加在最后，多的去掉。编辑消息时框里的图是那条消息的
  // 手机上不夹图：电脑上写了一半、夹着图的草稿，图的位置换成换行（最后面的直接去掉），图都到上面那排
  const text = editingMsg ? typed
    : mobile ? (typed.includes(IMAGE_MARK) ? typed.replace(/￼+$/, '').replaceAll(IMAGE_MARK, '\n') : typed)
    : alignMarks(typed, inlineDrafts.length)
  const savedReply = useReplyDraft((s) => s.byConversation[c.id])
  // 记下的是点「回复」那一刻的样子（刷新后从本机读回来的也是）：那条消息后来改了就显示新的，删了就不再回复它
  const liveReply = useMessageStore((s) =>
    savedReply ? s.byConversation[c.id]?.messages.find((m) => m.id === savedReply.id) : undefined,
  )
  const replyDeleted = liveReply !== undefined && liveReply.deletedAt !== null
  const replyTo = replyDeleted ? undefined : (liveReply ?? savedReply)
  const replyingTo = replyTo ? t('chat.replyingTo', { name: displayName(members, replyTo.senderId, t) }) : ''
  // 引用条上那条消息的一句话（贴纸、只有附件的写它是什么）
  const replyText = !replyTo ? ''
    : replyTo.sticker ? stickerLabel(replyTo.sticker, t)
    : plainText(replyTo.body).trim() === '' && replyTo.attachments?.[0] ? attachmentLabel(replyTo.attachments[0], t)
    : plainText(replyTo.body)
  const setReply = useReplyDraft((s) => s.set)
  // 引用的文件位置（「引用这一页」「引用 B2」）
  const savedQuote = useFileQuoteDraft((s) => s.byConversation[c.id])
  const setFileQuote = useFileQuoteDraft((s) => s.set)
  const savedCard = useWorkCardDraft((s) => s.byConversation[c.id])
  const setWorkCard = useWorkCardDraft((s) => s.set)
  // 回复的那条被删了：草稿里也去掉（存在本机的那份也跟着清）
  useEffect(() => {
    if (replyDeleted) setReply(c.id, undefined)
  }, [replyDeleted, c.id, setReply])
  const [caret, setCaret] = useState(() => text.length)
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState<number | null>(null)
  // 从候选里选过的人：发送时正文里还有「@名字」的才算 @ 了他
  const picked = useRef(new Map<string, string>())
  const pickedAll = useRef<string | null>(null)
  /** 能 @全部的：频道、话题、工作组和小群；私聊只有一个人，不用 */
  const hasMentionAll = c.type === 'channel' || c.type === 'group'
  /** 这段话 @ 了所有人吗：选的、手打的 @全部、@all 都算 */
  const allIn = (body: string) => (hasMentionAll ? mentionAllIn(body, picked.current.values(), pickedAll.current) : null)
  // 图片夹在字中间（像 Teams）：输入框按图片分成几段，每段一个 textarea，图片的预览排在段和段之间。
  // text 是整段话，图片的位置是 IMAGE_MARK；caret 也按整段话算
  const segments = text.split(IMAGE_MARK)
  // 哪几段里有要画成图片的表情（见 EmojiMirror）
  const emojiShown = segments.map(hasEmojiImage)
  const segRefs = useRef<(HTMLTextAreaElement | null)[]>([])
  const lastFocused = useRef<HTMLTextAreaElement | null>(null)
  // 按下发送键那一刻是不是在打字（键盘开着）：发完要把焦点留在输入框
  const typingAtPress = useRef(false)
  const textRef = useRef(text)
  useLayoutEffect(() => {
    textRef.current = text
  })
  /** 现在该把焦点放回哪一段：上次在打字的那段，没有就最后一段 */
  const input = () => {
    if (lastFocused.current?.isConnected) return lastFocused.current
    const list = segRefs.current.filter((el) => el?.isConnected)
    return list[list.length - 1] ?? null
  }
  /** 光标放到最下面一段的最后：图片都在上面，接着在它们下面打字 */
  const focusEnd = () => {
    const el = segRefs.current.filter((x) => x?.isConnected).at(-1)
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }
  /** 光标放到整段话的第 pos 个字处（等这次的字画出来以后） */
  const focusAt = (pos: number) =>
    requestAnimationFrame(() => {
      const parts = textRef.current.split(IMAGE_MARK)
      let start = 0
      for (let i = 0; i < parts.length; i++) {
        const end = start + parts[i].length
        if (pos <= end || i === parts.length - 1) {
          const el = segRefs.current[i]
          if (!el) return
          const local = Math.max(0, Math.min(pos - start, parts[i].length))
          el.focus()
          el.setSelectionRange(local, local)
          return
        }
        start = end + 1
      }
    })
  const id = useId()
  const body = bodyToSend(text)
  // 正文里有网址：输入框上面先显示卡片的样子，点 × 这条就不带卡片（编辑消息时不显示，卡片跟着网址变）
  const link = useLinkPreviewDraft(body, !editingMsg)
  const tooLong = text.length > MAX
  const editingId = editingMsg?.id
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<unknown>(null)
  const draftPicked = useRef<{ picked: Map<string, string>; all: string | null } | null>(null)
  const uploading = files.some((f) => f.status === 'uploading')
  const brokenFile = files.some((f) => f.status === 'failed')
  // 没发出去的放回来时，加上输入框里后来加的，可能超过一条消息的上限：要先去掉几个
  const tooManyFiles = files.length > MAX_FILES
  // 还在传也能点发送：整条先收起来，传完自动发出去（sendDrafts）。有没传上的要先重试或去掉
  const canSend = (body !== '' || files.length > 0) && !tooLong && !brokenFile && !tooManyFiles
  // 点了发送、在等上传的消息（这个会话的）：还在传的、没传上的是消息列表里的气泡；点了取消、放回输入框的，刷新前在等的，由这里拿回输入框
  const queued = useAttachmentDrafts((s) => s.queued[c.id]) ?? NO_QUEUE
  // 刷新前还在等上传的消息放回输入框时说一声（不会自己发）
  const [queueNotice, setQueueNotice] = useState<'restored' | null>(null)
  const [fileNotice, setFileNotice] = useState<'too_large' | 'too_large_gallery' | 'too_many' | 'drag_failed' | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  // 贴纸面板（加贴纸、整理都在面板里）
  const [stickers, setStickers] = useState<'closed' | 'panel'>('closed')
  const rememberSticker = useRecentStickers((s) => s.use)
  // 表情面板（和贴纸面板同一个位置，同时只开一个）
  const [emojiOpen, setEmojiOpen] = useState(false)
  // 手机上表情和贴纸合成一个按钮（像 Telegram），面板最下面切换；再点按钮打开上次看的那个
  const lastPanel = useRef<'emoji' | 'stickers'>('emoji')
  // 拍照 / 录视频的弹窗；拍好的放进附件里，和选的文件一样
  const [cameraOpen, setCameraOpen] = useState(false)
  // 工具栏上的「安排会议」：日历新建事件，关联这个会话（建好会话里出现会议卡片）
  const [meetingOpen, setMeetingOpen] = useState(false)
  // 安卓 App（新外壳）用系统相机，拍的原图原视频存在相册 DCIM/Chat。手机上「+」里直接有「拍照」「录像」；
  // 平板宽度（不是手机外框）点相机按钮弹「拍照 / 录像」（选图在「+」里，这里不再重复）。
  // 旧外壳没有系统相机：WebView 里录的视频是黑的，只给拍照
  const shellInfo = useNativeInfo()
  const systemCamera = !!native && shellInfo?.nativeCamera === true
  const [cameraSheet, setCameraSheet] = useState(false)
  const photoInput = useRef<HTMLInputElement>(null)
  const videoInput = useRef<HTMLInputElement>(null)
  // 系统相机录的视频太大没加上：原视频还在相册里，告诉他去哪找
  const [savedInGallery, setSavedInGallery] = useState(false)
  const openCamera = () => {
    if (!native) return setCameraOpen(true)
    void nativeInfo().then((info) => (info?.nativeCamera ? setCameraSheet(true) : setCameraOpen(true)))
  }
  const pickFromSheet = (button: HTMLElement, input: HTMLInputElement | null | (() => void)) => {
    // 先把面板（模态的 <dialog>）关掉，外面的 <input> 才不是 inert，点得动
    const sheet = button.closest('dialog')
    if (sheet?.open && typeof sheet.close === 'function') sheet.close()
    setCameraSheet(false)
    setAttachMenu(false)
    if (typeof input === 'function') input()
    else input?.click()
  }
  // 手机上的「+」：新安卓 App 弹自己的相册面板（像 Telegram）；浏览器和旧 App 弹「照片和视频 / 拍照 / 文件」，
  // 「照片和视频」打开系统的选图界面（安卓的照片选择器、iPhone 的「照片」）。电脑上还是直接选文件
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [attachMenu, setAttachMenu] = useState(false)
  const mediaInput = useRef<HTMLInputElement>(null)
  // 新建表格、文档、演示（ADR-0041）：建好马上发出去，发到了就打开编辑器。电脑上回形针先出菜单；没有在线编辑器时还是直接选文件
  const canCreate = useCanCreateFiles()
  const plus = useRef<HTMLButtonElement>(null)
  const [plusMenu, setPlusMenu] = useState<{ x: number; y: number } | null>(null)
  const [newFile, setNewFile] = useState<NewFileKind | null>(null)
  const opener = useContext(FileOpener)
  // 等新建的那条发到：换了会话就不等了，也不会在别的会话里突然打开
  const stopWaiting = useRef<(() => void) | null>(null)
  useEffect(() => () => stopWaiting.current?.(), [])
  const createFile = async (file: File) => {
    const attachment = await uploadFile(c.id, file, () => undefined)
    stopWaiting.current?.()
    const stop = useMessageStore.subscribe((s) => {
      const message = s.byConversation[c.id]?.messages.find((m) => m.attachments.some((a) => a.id === attachment.id))
      if (!message) return
      stop()
      opener?.open(message.attachments.find((a) => a.id === attachment.id)!,
        { messageId: message.id, seq: message.seq, senderId: message.senderId, sentAt: message.createdAt }, undefined, true)
    })
    stopWaiting.current = stop
    send(c.id, { body: '', attachments: [attachment] })
  }
  const newFileHint = () => t(c.type === 'self' ? 'newFile.hintSelf' : c.type === 'dm' ? 'newFile.hintDirect' : 'newFile.hintGroup',
    { name: conversationTitle(c, members, me.id, t) })
  const onPlus = () => {
    if (!mobile && canCreate) {
      const box = plus.current!.getBoundingClientRect()
      return setPlusMenu({ x: box.left, y: box.top - 8 })
    }
    if (!mobile) return picker.current?.click()
    if (!native || !hasGallery()) return setAttachMenu(true)
    void nativeInfo().then((info) => {
      // 旧外壳读相册文件时 offset 总是 0（超过 512 KB 的图读坏、变成文件卡片），相册面板（原生的、网页画的）都不用，
      // 改用系统的选图界面，文件由 WebView 自己读
      if (!info?.readOffsets) return setAttachMenu(true)
      if (info.gallerySheet && hasGallerySheet()) return openNativeSheet()
      if (info.gallery) setGalleryOpen(true)
      else setAttachMenu(true)
    })
  }
  // 正在编辑的图片附件（草稿的 key 和原文件）
  const [editing, setEditing] = useState<{ key: string; file: File; tool?: Tool } | null>(null)
  // 正在剪的视频（草稿的 key、本机原片的地址、上次的剪法）。地址打开时建，关掉时放
  const [editingVideo, setEditingVideo] = useState<{ key: string; url: string; initial?: AttachmentDraft['videoEdit'] } | null>(null)
  const closeVideoEditor = () => {
    if (editingVideo) URL.revokeObjectURL(editingVideo.url)
    setEditingVideo(null)
  }
  const editDraft = (key: string, tool?: Tool) => {
    const file = draftFile(key)
    if (!file) return
    const draft = files.find((f) => f.key === key)
    if (draft && isVideoDraft(draft)) setEditingVideo({ key, url: URL.createObjectURL(file), initial: draft.videoEdit })
    else setEditing({ key, file, tool })
  }
  // 正在整屏看的待发照片（草稿的 key）
  const [viewingPhoto, setViewingPhoto] = useState<string | null>(null)
  // 看图是发图预览（手机上选好、拍好照片后，像 WhatsApp）：下面有缩略图、说明框和发送
  const [sendPreview, setSendPreview] = useState(false)
  // 发图预览里能看的：有本地预览的照片和视频（外壳直接传的大文件没有，看不了，照样一起发）
  const previewable = useMemo(() => files.filter((f) => isPhotoDraft(f) || isVideoDraft(f)), [files])
  // 每张各写各的说明（captions.ts）：和框里的字是同一份，savedCaptions 记着哪句是哪张的；captionHome 是打开预览时看的那张，已经打的字归它
  const [savedCaptions, setSavedCaptions] = useState<Captions>({})
  const [captionHome, setCaptionHome] = useState<string>()
  const captionItems = files.map((f) => ({ key: f.key, inline: !mobile && isInlineImage(f.type) }))
  const captions = captionsOf(text, captionItems, savedCaptions,
    previewable.some((f) => f.key === captionHome) ? captionHome : previewable[0]?.key)
  const writeCaptions = (next: Captions, items = captionItems) => {
    setSavedCaptions(next)
    update(mergeCaptions(items, next))
  }
  // 编辑完：从发图预览点进来的回到预览（在那里写说明、发），别的回输入框
  const afterEdit = (key: string) => {
    if (sendPreview) setViewingPhoto(key)
    else focusEnd()
  }
  const openSendPreview = (key: string) => {
    input()?.blur()
    setViewingPhoto(key)
    setSendPreview(true)
    // 接着加图时不换：打过的字还是原来那张的
    const now = useAttachmentDrafts.getState().byConversation[c.id] ?? []
    setCaptionHome((home) => (now.some((d) => d.key === home) ? home : key))
  }
  /** 现在输入框里有哪些草稿（加文件前记一下，加完就知道新加了哪些） */
  const draftKeys = () => new Set((useAttachmentDrafts.getState().byConversation[c.id] ?? []).map((d) => d.key))
  /**
   * 手机上选好、拍好的照片和视频先整屏预览（像 WhatsApp）：翻着看、编辑、去掉，下面写说明再发，不再马上发出去。
   * 新加的里面一个能看的都没有时：sendIfNone 就照旧马上发（相册面板、相机的「发送」），否则只是留在输入框。first：先看新加的第几个
   */
  /** 附件传完就发（框里的字一起） */
  const sendWhenAttached = () => {
    sendAfterAttach.current = true
  }
  const previewAdded = (before: Set<string>, sendIfNone: boolean, first = 0) => {
    const added = (useAttachmentDrafts.getState().byConversation[c.id] ?? []).filter((d) => !before.has(d.key))
    if (added.length === 0) return
    const shown = added.filter((d) => isPhotoDraft(d) || isVideoDraft(d))
    const pick = added[first] && shown.includes(added[first]) ? added[first] : shown[0]
    if (!editingId && pick) openSendPreview(pick.key)
    else if (sendIfNone) sendAfterAttach.current = true
  }
  // 关了看图 / 发图预览后要把焦点放回输入框：不放回的话焦点掉到页面上，没打字直接按回车发不出去
  const refocusAfterPhoto = useRef(false)
  const closePhoto = useCallback(() => {
    setViewingPhoto(null)
    setSendPreview(false)
    // 手机上不把焦点放回输入框：键盘会弹出来
    refocusAfterPhoto.current = !mobile || narrowPc
  }, [mobile, narrowPc])
  // 等预览真的关掉再放：关之前它是打开的模态弹窗，外面的输入框拿不到焦点，弹窗一拿掉焦点又掉到页面上
  useEffect(() => {
    if (viewingPhoto || !refocusAfterPhoto.current) return
    refocusAfterPhoto.current = false
    focusEnd()
  }, [viewingPhoto])

  // 截图：剪刀按钮或 Ctrl+Alt+A → 浏览器选屏幕 → 截一帧 → 编辑器里裁剪、标注 → 放进输入框或复制。
  // 手机上没有截屏接口，不显示剪刀。新版桌面版由外壳盖全屏框选（不弹选择窗口），框好的图经 pendingShot 回到这里
  const snipSupport = useMemo(() => captureSupport(), [])
  // Mac 上提示写 ⌃⌥A、系统截图的按法
  const mac = useMemo(() => isMac(), [])
  const desktopSnip = typeof desktop?.startSnip === 'function'
  const canSnip = !mobile && (desktopSnip || snipSupport !== 'unsupported')
  const [shot, setShot] = useState<File | null>(null)
  const [snipNotice, setSnipNotice] = useState<'insecure' | 'failed' | 'copied' | 'downloaded' | null>(null)
  // 「+」里的「粘贴图片」没读到：剪贴板里没有图片，或者浏览器不让读
  const [clipNotice, setClipNotice] = useState<'none' | 'denied' | null>(null)
  const snipping = useRef(false)
  const takeScreenshot = async () => {
    if (desktopSnip) return desktop?.startSnip?.()
    if (snipSupport === 'insecure') return setSnipNotice('insecure')
    if (snipping.current) return
    snipping.current = true
    setSnipNotice(null)
    try {
      const file = await captureScreen(screenshotName(t('snip.filePrefix')))
      if (file) setShot(file)
    } catch {
      setSnipNotice('failed')
    } finally {
      snipping.current = false
    }
  }
  const takeScreenshotRef = useRef(takeScreenshot)
  useEffect(() => {
    takeScreenshotRef.current = takeScreenshot
  })
  useEffect(() => {
    if (!canSnip) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      // 按键位置认 A：Mac 上按住 Option 时 e.key 是「å」，只看 e.key 认不出 Control+Option+A
      if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey || (e.code !== 'KeyA' && e.key.toLowerCase() !== 'a')) return
      // 开着别的弹窗时不截
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      void takeScreenshotRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canSnip])
  // 「已复制」过几秒自己消失；打不开截图的原因留着，等用户点「知道了」
  useEffect(() => {
    if (snipNotice !== 'copied' && snipNotice !== 'downloaded') return
    const timer = window.setTimeout(() => setSnipNotice(null), 4000)
    return () => window.clearTimeout(timer)
  }, [snipNotice])

  // 语音消息：没有字、没有文件时，发送按钮换成麦克风。电脑上点一下开始录、点发送发出去；
  // 手机上跟 WhatsApp 一样：按住说话、松手发送，按着往左滑不发，往上滑锁定（可以松手接着录，再点发送或垃圾桶）
  const [voiceSending, setVoiceSending] = useState(false)
  // 没发出去的那段语音，可以点「重试」再发
  const [failedVoice, setFailedVoice] = useState<Recording | null>(null)
  const sendVoice = (recording: Recording) => {
    const replyId = replyTo?.id ?? null
    const fileQuote = savedQuote
    const workCard = savedCard
    const file = new File([recording.blob], voiceFileName(recording.mimeType), { type: recording.mimeType })
    setVoiceSending(true)
    setFailedVoice(null)
    uploadFile(c.id, file, () => undefined, undefined, { durationMs: recording.durationMs, waveform: recording.waveform })
      .then((attachment) => {
        send(c.id, { body: '', replyToId: replyId, mentionIds: [], mentionsAll: false, attachments: [attachment], fileQuote, workCard })
        if (replyId) setReply(c.id, undefined)
        if (fileQuote) setFileQuote(c.id, undefined)
        if (workCard) setWorkCard(c.id, undefined)
        window.dispatchEvent(new CustomEvent('chat:sent', { detail: c.id }))
      })
      .catch(() => setFailedVoice(recording))
      .finally(() => setVoiceSending(false))
  }
  const voice = useVoiceRecording(sendVoice)

  // 圆形视频消息（像 WhatsApp）：手机上点一下麦克风换成摄像机，按住录一段圆形小视频，松手直接发出去；
  // 相机弹窗的「视频消息」模式录的也走这里。安卓 App 的 WebView 录的视频是黑的，那里没有
  const [failedRound, setFailedRound] = useState<Clip | null>(null)
  const sendRound = (clip: Clip) => {
    const replyId = replyTo?.id ?? null
    const fileQuote = savedQuote
    const workCard = savedCard
    setVoiceSending(true)
    setFailedRound(null)
    uploadFile(c.id, clip.file, () => undefined, undefined, undefined, clip.durationMs)
      .then((attachment) => {
        send(c.id, { body: '', replyToId: replyId, mentionIds: [], mentionsAll: false, attachments: [attachment], fileQuote, workCard })
        if (replyId) setReply(c.id, undefined)
        if (fileQuote) setFileQuote(c.id, undefined)
        if (workCard) setWorkCard(c.id, undefined)
        window.dispatchEvent(new CustomEvent('chat:sent', { detail: c.id }))
      })
      .catch(() => setFailedRound(clip))
      .finally(() => setVoiceSending(false))
  }
  const roundAvailable = !native && roundSupport() === 'ok'
  const recording = voice.phase !== 'idle'
  const showMic = !canSend && body === '' && files.length === 0 && !tooLong
  const micAvailable = voiceSupport() === 'ok'
  // 手机上按住说话：按下的位置和时间；slide 是手指现在往左（x）、往上（y）滑了多远，没按着时是 null
  const holdStart = useRef<{ x: number; y: number; at: number } | null>(null)
  const [slide, setSlide] = useState<{ x: number; y: number } | null>(null)
  // 上滑锁定了：不用按着，录音条上有垃圾桶，右边是发送
  const [voiceLockedRaw, setVoiceLocked] = useState(false)
  const voiceLocked = voiceLockedRaw && recording
  // 按下麦克风那一刻输入框下面有没有一行提示（见 showHint）
  const [hintAtPress, setHintAtPress] = useState(false)
  const endHold = () => {
    holdStart.current = null
    setSlide(null)
  }

  // 电脑上录音时按 Esc 不发了
  const cancelVoice = voice.cancel
  useEffect(() => {
    if (!recording || mobile) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') cancelVoice()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [recording, mobile, cancelVoice])

  // 手机上按着录音时不为它加一行提示：那一行一出来整个输入框往上跳，麦克风就不在手指下面了（WhatsApp 也不写字，
  // 录音条上的「‹ 左滑取消」和上面的小锁就是提示）。锁定后手已经松开，再显示「点右边发送，点垃圾桶不发」
  // 反过来，按下时下面本来就有一行（比如刚才「按住麦克风说话」的提示）：按着时留着这一行，换成「松手发送…」，也不跳
  const showHint = !enterIsNewLine || text.length > MAX - 500 || fileNotice !== null || uploading
    || (recording && (!mobile || voiceLocked || hintAtPress)) || voiceSending
    || voice.problem !== null || failedVoice !== null || failedRound !== null || snipNotice !== null || editError !== null || queueNotice !== null
    || tooManyFiles || clipNotice !== null

  const update = (value: string, at?: number) => {
    setText(value)
    setCaret(at ?? value.length)
    setHighlight(0)
    // 编辑时框里是那条消息的内容，不算草稿，也不算「正在输入」
    if (!editingId) {
      drafts.set(draftKey, value)
      reportTyping(c.id, value)
    } else {
      useEditDraft.getState().setText(c.id, value)
    }
  }

  /**
   * 加文件：图片插在光标处（字从光标处断开，图片夹在中间），别的文件放到上方的卡片里。加上了返回 true。
   * 框里还没有图、光标在字的最后（刚打完字）：图放在字的上面，打字的地方一直在最下面。text：框里的字，刚整理过、还没重画时自己给
   */
  const attach = (list: Iterable<File | ShellFile>, pos = caret, text = textRef.current) => {
    const picked = [...list]
    setSavedInGallery(false)
    // 编辑消息时不能加附件（按钮都收起来了）；桌面版框好的截图这时候来了，先放进附件，编辑完排在最后
    if (editingId) {
      const problem = addFiles(c.id, picked)
      setFileNotice(problem)
      return problem === null
    }
    const at = Math.max(0, Math.min(pos, text.length))
    const k = marksBefore(text, at)
    const index = k < inlineDrafts.length ? files.indexOf(inlineDrafts[k]) : files.length
    const countInline = () => inlineOf(useAttachmentDrafts.getState().byConversation[c.id] ?? []).length
    const before = countInline()
    const problem = addFiles(c.id, picked, index)
    setFileNotice(problem)
    const added = countInline() - before
    if (added > 0) {
      const above = !text.includes(IMAGE_MARK) && at >= text.trimEnd().length
      const next = above ? IMAGE_MARK.repeat(added) + text : text.slice(0, at) + IMAGE_MARK.repeat(added) + text.slice(at)
      const caretAt = above ? next.length : at + added
      update(next, caretAt)
      focusAt(caretAt)
    } else {
      input()?.focus()
    }
    return problem === null
  }
  /** 选文件、粘贴：先放进输入框，里面有照片、视频就打开发图预览（像 WhatsApp），在那里写说明、发 */
  const attachAndPreview = (list: Iterable<File | ShellFile>, pos = caret, text = textRef.current) => {
    const before = draftKeys()
    const all = attach(list, pos, text)
    previewAdded(before, false)
    return all
  }

  /** 手机浏览器「+」里的「粘贴图片」：读剪贴板里的图片，像粘贴一样放进来 */
  const pasteFromClipboard = () => {
    setClipNotice(null)
    void readImage().then((got) => {
      if (typeof got === 'string') setClipNotice(got)
      else attachAndPreview([got])
    })
  }

  /** 整段话里第 i 段从哪个位置开始 */
  const segStart = (i: number) => segments.slice(0, i).reduce((n, s) => n + s.length + 1, 0)

  /** 去掉输入框里第 k 张图（光标停在它原来的位置） */
  const removeInline = (k: number) => {
    const pos = segStart(k) + segments[k].length
    const d = inlineDrafts[k]
    if (d) removeDraft(c.id, d.key)
    update(removeMark(text, k), pos)
    focusAt(pos)
  }

  // 桌面版框好的图：输入框一出现（或图来了）就拿走。框选窗口里已经标注好的直接放进附件（和微信一样），
  // 旧外壳交来的没标注，在截图编辑器里打开；正开着别的截图就不换
  const attachRef = useRef(attach)
  useEffect(() => {
    attachRef.current = attach
  })
  useEffect(() => {
    const grab = () => {
      if (!usePendingShot.getState().shot) return
      const shot = usePendingShot.getState().take()
      if (shot?.annotated) attachRef.current([shot.file])
      else if (shot) setShot((open) => open ?? shot.file)
    }
    grab()
    return usePendingShot.subscribe(grab)
  }, [])

  const query = mentionQuery(text, caret)
  // 整屏看图、发图预览开着时，名单在预览自己的说明框上面，框里的不出
  const open = query !== null && dismissed !== query.start && !viewingPhoto

  /** @ 后面打了这些字，能选谁 */
  const suggest = useCallback((typedName: string): Suggestion[] => {
    const q = typedName.toLowerCase()
    const list: Suggestion[] = []
    if (hasMentionAll && MENTION_ALL_MATCH.some((word) => word.startsWith(q))) {
      const hint = t(c.type === 'group' ? 'chat.mentionAllGroupHint' : 'chat.mentionAllHint')
      list.push({ key: 'all', label: `@${t('chat.mentionAllName')}`, name: t('chat.mentionAllName'), hint })
    }
    for (const userId of c.memberIds) {
      if (userId === me.id) continue
      const name = displayName(members, userId, t)
      if (!name.toLowerCase().includes(q)) continue
      list.push({ key: userId, label: `@${name}`, name, userId, avatarUrl: avatarOf(members, userId) })
    }
    return list.slice(0, MAX_SUGGESTIONS)
  }, [hasMentionAll, c.type, c.memberIds, me.id, members, t])
  const suggestions = query ? suggest(query.query) : []
  /** 选了谁：发送时正文里还有这个名字就 @ 他 */
  const pick = (s: Suggestion) => {
    if (s.userId) picked.current.set(s.userId, s.label)
    else pickedAll.current = s.label
  }

  // 点了某条消息的「回复」：光标放进输入框
  useEffect(() => {
    const onFocus = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== c.id) return
      // 要打开发图预览（看大图里编辑好的图、拖进来的图）：焦点给预览的说明框，手机上也不弹键盘
      if (useSendPreviewRequest.getState().byConversation[c.id]) return
      input()?.focus()
    }
    window.addEventListener('chat:focus-composer', onFocus)
    return () => window.removeEventListener('chat:focus-composer', onFocus)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- input() 每次现找输入框
  }, [c.id, mobile])

  // 看大图里编辑好的图、拖进聊天的图放进了这个输入框（mediaTools 的 sendEditedImage、ConversationPage）：打开发图预览写说明
  const takePreviewRequest = useRef((_key: string | undefined) => {})
  useLayoutEffect(() => {
    takePreviewRequest.current = (key) => {
      if (!key) return
      useSendPreviewRequest.getState().request(c.id, undefined)
      // 直接从草稿里查：请求是加完草稿马上来的，这时输入框还没按新草稿重画
      const draft = useAttachmentDrafts.getState().byConversation[c.id]?.find((f) => f.key === key)
      if (!editingId && draft && (isPhotoDraft(draft) || isVideoDraft(draft))) openSendPreview(key)
      else input()?.focus()
    }
  })
  useEffect(() => {
    // 输入框没挂着时来的请求（手机上在会话信息页里编辑的图），回到聊天时接着打开
    takePreviewRequest.current(useSendPreviewRequest.getState().byConversation[c.id])
    return useSendPreviewRequest.subscribe((s) => takePreviewRequest.current(s.byConversation[c.id]))
  }, [c.id])

  // 每一段跟着内容长高；整个输入框最多到一定高度后出现滚动条（样式里的 max-height）。
  // 夹了图片、有换行或字多到折行时「展开」：输入区占上面一整行，按钮排到下面一行（像 Teams），不再被左边的按钮挤到右边。
  // 折行是打字时看出来的（wrapped），清空才收回，免得变宽少折一行又缩回去、来回跳
  const [wrapped, setWrapped] = useState(false)
  const tall = text !== '' && (wrapped || text.includes(IMAGE_MARK) || text.includes('\n'))

  // 手机：字多到输入框装不下（要在框里滚动）时，右上角出现「展开」，点了整屏写（像笔记本）。
  // 还是同一个输入框，只是撑满屏幕，草稿不会丢；展开记在这一条历史里，安卓的返回键先收起，不离开聊天
  // 不在路由里（有的测试单独画输入框）就没有展开
  const location = useContext(UNSAFE_LocationContext)?.location
  const navigator = useContext(UNSAFE_NavigationContext)?.navigator
  const expanded = mobile && !!(location?.state as { composerExpanded?: boolean } | null)?.composerExpanded
  const pushedExpand = useRef(false)
  const editorEl = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const expand = () => {
    if (!location || !navigator) return
    pushedExpand.current = true
    const state = (location.state && typeof location.state === 'object' ? location.state : {}) as Record<string, unknown>
    navigator.push(`${location.pathname}${location.search}`, { ...state, composerExpanded: true })
    requestAnimationFrame(() => input()?.focus())
  }
  const collapse = () => {
    if (!expanded || !location || !navigator) return
    if (pushedExpand.current) navigator.go(-1)
    else {
      // 刷新后还记着展开（这一条历史是以前推的）：原地改回不展开，不往回退出聊天
      const { composerExpanded: _, ...rest } = (location.state ?? {}) as Record<string, unknown>
      navigator.replace(`${location.pathname}${location.search}`, rest)
    }
    pushedExpand.current = false
    // 收起后框只有 5 行高：光标在最后就滚到最后，看得到接着打的地方
    requestAnimationFrame(() => {
      const el = input()
      if (el && el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight
    })
  }

  useLayoutEffect(() => {
    fitHeights(segRefs.current)
    const el = editorEl.current
    // 外面那层装不下，或者（手机上一段字时）textarea 自己装不下
    const over = (x: HTMLElement | null) => !!x && x.scrollHeight > x.clientHeight + 4
    setOverflowing(over(el) || segRefs.current.some((t) => t?.isConnected && over(t)))
  }, [text, tall, expanded])

  // 开始编辑：框里换成那条消息的内容，原来 @ 的人算选过的（正文里还留着名字的保存时照样 @）
  const namesRef = useRef({ members, t })
  useEffect(() => {
    namesRef.current = { members, t }
  })
  useEffect(() => {
    const begin = (m: Message, fill: boolean) => {
      const { members: names, t: tr } = namesRef.current
      draftPicked.current ??= { picked: new Map(picked.current), all: pickedAll.current }
      picked.current = new Map(m.mentionIds.map((userId) => [userId, `@${displayName(names, userId, tr)}`]))
      pickedAll.current = m.mentionsAll ? (OLD_MENTION_ALL_LABELS.find((label) => m.body.includes(label)) ?? null) : null
      if (!fill) return
      setText(m.body)
      setCaret(m.body.length)
      setHighlight(0)
      setEditError(null)
      focusAt(m.body.length)
    }
    // 回到这个会话时还在编辑：框里的字已经是那条消息（useState 的初始值），只补上 @ 过的人
    const already = useEditDraft.getState().byConversation[c.id]
    if (already) begin(already, false)
    return useEditDraft.subscribe((state, prev) => {
      const m = state.byConversation[c.id]
      if (m && m.id !== prev.byConversation[c.id]?.id) begin(m, true)
    })
  }, [c.id])

  /** 结束编辑（保存了或取消）：没发的草稿和它 @ 的人回来 */
  const leaveEdit = () => {
    stopEdit(c.id)
    const saved = drafts.get(draftKey) ?? ''
    setText(saved)
    setCaret(saved.length)
    picked.current = draftPicked.current?.picked ?? new Map()
    pickedAll.current = draftPicked.current?.all ?? null
    draftPicked.current = null
    setEditError(null)
    focusAt(saved.length)
  }
  // 正在编辑的那条被删了（别的设备上删的、刷新前就删了）：不能再改，退出编辑
  const editDeleted = useMessageStore((s) => {
    if (!editingId) return false
    const live = s.byConversation[c.id]?.messages.find((m) => m.id === editingId)
    return live !== undefined && live.deletedAt !== null
  })
  const leaveEditRef = useRef(leaveEdit)
  useEffect(() => {
    leaveEditRef.current = leaveEdit
  })
  useEffect(() => {
    if (editDeleted) leaveEditRef.current()
  }, [editDeleted])
  // 安卓返回键：先收起 @ 的候选，再退出编辑（和 Esc 一样）
  useBackClose(!!editingId, leaveEdit)
  useBackClose(open && suggestions.length > 0, () => query && setDismissed(query.start))

  const saveEdit = async () => {
    if (!editingMsg || saving || !body || tooLong) return
    if (body === bodyToSend(editingMsg.body)) return leaveEdit()
    const mentionIds = [...picked.current].filter(([, label]) => body.includes(label)).map(([userId]) => userId)
    const mentionsAll = allIn(body) !== null
    setSaving(true)
    setEditError(null)
    try {
      await edit(editingMsg, { body, mentionIds, mentionsAll })
      leaveEdit()
    } catch (e) {
      setEditError(e)
    } finally {
      setSaving(false)
    }
  }

  const choose = (s: Suggestion) => {
    if (!query) return
    const insert = `${s.label} `
    const next = text.slice(0, query.start) + insert + text.slice(caret)
    const at = query.start + insert.length
    pick(s)
    update(next, at)
    focusAt(at)
  }

  // 别的会话里拖进来的文件（ConversationPage 处理拖放）也提示超限
  useEffect(() => {
    const onNotice = (e: Event) => {
      const detail = (e as CustomEvent<{ conversationId: string; problem: 'too_large' | 'too_many' | 'drag_failed' | null }>).detail
      if (detail.conversationId !== c.id) return
      setFileNotice(detail.problem)
      setSavedInGallery(false)
    }
    window.addEventListener('chat:file-notice', onNotice)
    return () => window.removeEventListener('chat:file-notice', onNotice)
  }, [c.id])

  /** 粘贴截图：剪贴板里只有文件、没有文字时当附件加进来，图片插在光标处 */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>, i: number) => {
    const pasted = [...e.clipboardData.files]
    if (pasted.length === 0 || e.clipboardData.types.includes('text/plain')) return
    e.preventDefault()
    attachAndPreview(pasted, segStart(i) + e.currentTarget.selectionStart)
  }

  /** 点了面板里的贴纸：马上单独发出去（输入框里的字不动），正在回复的话贴纸也算回复 */
  const sendSticker = (sticker: StickerInfo) => {
    send(c.id, { body: '', replyToId: replyTo?.id ?? null, sticker })
    rememberSticker(sticker)
    setReply(c.id, undefined)
    // 面板不关，可以接着发（像微信、Telegram）；要关点键盘按钮、点聊天区或按 Esc
    window.dispatchEvent(new CustomEvent('chat:sent', { detail: c.id }))
  }
  const closePanel = () => setStickers('closed')

  /** 点了表情面板里的表情：插到光标处（选中了字就替换掉），光标放到表情后面 */
  const insertEmoji = (emoji: string) => {
    useRecentEmoji.getState().use(emoji)
    const el = input()
    let from = Math.max(0, Math.min(caret, text.length))
    let to = from
    // 选中了一段字：caret 只记了开头，从输入框里拿选区
    const i = el ? segRefs.current.indexOf(el) : -1
    if (el && i >= 0 && el.selectionEnd > el.selectionStart) {
      from = segStart(i) + el.selectionStart
      to = segStart(i) + el.selectionEnd
    }
    const at = from + emoji.length
    update(text.slice(0, from) + emoji + text.slice(to), at)
    // 手机上不抢焦点：不然键盘弹出来把面板顶走
    if (mobile) return
    focusAt(at)
  }
  const closeEmoji = useCallback(() => setEmojiOpen(false), [])
  /** 手机上表情或贴纸面板开着（这时键盘收着，表情按钮画成键盘） */
  const mobilePanelOpen = mobile && (emojiOpen || stickers === 'panel')

  // 手机表情面板里的搜索框（点底部放大镜才出来）；面板关了就收起
  const [emojiSearch, setEmojiSearch] = useState(false)
  const [wasEmojiOpen, setWasEmojiOpen] = useState(emojiOpen)
  if (emojiOpen !== wasEmojiOpen) {
    setWasEmojiOpen(emojiOpen)
    if (!emojiOpen) setEmojiSearch(false)
  }
  const endEmojiSearch = useCallback(() => setEmojiSearch(false), [])

  /** 退格：删光标前一个字或表情（选中了一段就删那一段），像键盘的退格 */
  const deleteBack = () => {
    const el = input()
    let from = Math.max(0, Math.min(caret, text.length))
    let to = from
    const i = el ? segRefs.current.indexOf(el) : -1
    if (el && i >= 0 && el.selectionEnd > el.selectionStart) {
      from = segStart(i) + el.selectionStart
      to = segStart(i) + el.selectionEnd
    }
    if (to === from) {
      if (from === 0) return
      from -= lastGrapheme(text.slice(0, from)).length
    }
    update(text.slice(0, from) + text.slice(to), from)
  }
  // 按住退格连着删：按住时用的是最新的字和光标
  const deleteRef = useRef(deleteBack)
  useLayoutEffect(() => {
    deleteRef.current = deleteBack
  })
  const repeat = useRef<{ wait?: number; tick?: number }>({})
  const stopRepeat = () => {
    clearTimeout(repeat.current.wait)
    clearInterval(repeat.current.tick)
    repeat.current = {}
  }
  useEffect(() => stopRepeat, [])

  /**
   * 手机上表情、贴纸面板最下面一条（像 WhatsApp）：左边搜索表情，中间「表情 | 贴纸」两个图标（在两个面板之间换，
   * 不用关了再开），右边退格。搜索和退格只在表情面板里有；编辑消息时没有贴纸
   */
  const panelSwitch = (current: 'emoji' | 'stickers') => {
    if (!mobile) return undefined
    const show = (next: 'emoji' | 'stickers') => {
      lastPanel.current = next
      setEmojiOpen(next === 'emoji')
      setStickers(next === 'stickers' ? 'panel' : 'closed')
    }
    const emoji = current === 'emoji'
    return (
      <div className="composer-panel-switch">
        {emoji ? (
          <button
            type="button"
            className={`composer-panel-icon${emojiSearch ? ' is-selected' : ''}`}
            aria-label={t('emoji.search')}
            aria-pressed={emojiSearch}
            onClick={() => setEmojiSearch((v) => !v)}
          >
            <SearchIcon width={22} height={22} aria-hidden="true" />
          </button>
        ) : (
          <span />
        )}
        {editingMsg ? (
          <span />
        ) : (
          <div className="composer-panel-tabs" role="tablist" aria-label={t('chat.emojiAndStickers')}>
            <button type="button" role="tab" aria-selected={emoji} aria-label={t('chat.emojiTab')}
              className={`composer-panel-icon${emoji ? ' is-selected' : ''}`} onClick={() => show('emoji')}>
              <SmileIcon width={22} height={22} aria-hidden="true" />
            </button>
            <button type="button" role="tab" aria-selected={!emoji} aria-label={t('stickers.panel')}
              className={`composer-panel-icon${!emoji ? ' is-selected' : ''}`} onClick={() => show('stickers')}>
              <StickerIcon width={22} height={22} aria-hidden="true" />
            </button>
          </div>
        )}
        {emoji ? (
          <button
            type="button"
            className="composer-panel-icon composer-backspace"
            aria-label={t('chat.backspace')}
            title={t('chat.backspace')}
            // 手指按下就删一个，按住 0.4 秒后连着删；键盘（回车、空格）按的 click 没有 detail，也删一个
            onPointerDown={(e) => {
              if (e.button !== 0) return
              stopRepeat()
              deleteRef.current()
              repeat.current.wait = window.setTimeout(() => {
                repeat.current.tick = window.setInterval(() => deleteRef.current(), 70)
              }, 400)
            }}
            onPointerUp={stopRepeat}
            onPointerCancel={stopRepeat}
            onPointerLeave={stopRepeat}
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => {
              if (e.detail === 0) deleteRef.current()
            }}
          >
            <BackspaceIcon width={24} height={24} aria-hidden="true" />
          </button>
        ) : (
          <span />
        )}
      </div>
    )
  }

  const captionParts = splitByCaption(files.map((f) => f.key), captions, previewable[0]?.key)
  /** 发出去：一般是一条；发图预览里几张各写了说明时分成几条，按图的顺序，回复和引用只跟着第一条 */
  const submitParts = (parts: { text: string; keys?: string[] }[], auto = false) => {
    parts.forEach((part, i) => {
      // 只记正文里还留着名字的 @。附件传好了马上发；还在传就整条收起来，传完自动发（正文里记了图片位置时，这些图排在附件最前面）
      const words = bodyToSend(part.text)
      sendDrafts(c.id, {
        text: part.text,
        replyTo: i === 0 ? (replyTo ?? null) : null,
        picked: [...picked.current].filter(([, label]) => words.includes(label)),
        pickedAll: allIn(words),
        ...(link.skip ? { noLinkPreview: true } : {}),
        ...(savedQuote && i === 0 ? { fileQuote: savedQuote } : {}),
        ...(savedCard && i === 0 ? { workCard: savedCard } : {}),
      }, part.keys)
    })
    link.reset()
    if (!auto) setFileNotice(null)
    setQueueNotice(null)
    picked.current.clear()
    pickedAll.current = null
    update('')
    setReply(c.id, undefined)
    setFileQuote(c.id, undefined)
    setWorkCard(c.id, undefined)
    collapse()
  }

  /** auto：相机、相册里点「发送」替用户点的：刚出的「太大没加上」提示留着 */
  const submit = (auto = false) => {
    if (editingId) return void saveEdit()
    if (!canSend) return
    // 手机上预览里给几张写了说明、关掉预览再点发送：框里的字没再改过，照样各发各的
    const split = mobile && captions === savedCaptions && captionParts.length > 1
    submitParts(split ? captionParts : [{ text }], auto)
  }

  // 没发出去的（气泡上点了取消、放回输入框，刷新前还在等上传）放回输入框：字放在最前面，后来打的字接在后面；
  // 附件放回最前面（失败的能重试），回复、@ 也放回来。正在编辑消息时先不放，编辑完再放
  const putBack = () => {
    const back = takeBackQueued(c.id)
    if (back.length === 0) return
    // 说明在图下面的那种（字里没记图的位置）：电脑上放回框里时图在前、字在后，和发的样子一样
    const words = (q: QueuedSend) =>
      mobile || q.text === '' || q.text.includes(IMAGE_MARK) ? q.text : IMAGE_MARK.repeat(inlineOf(q.drafts).length) + q.text
    // 手机上框里看不出哪句是哪张的：记着，再打开预览、再发时还是各归各的
    if (mobile) setSavedCaptions(Object.fromEntries(back.flatMap((q) => (q.text && q.drafts[0] ? [[q.drafts[0].key, q.text]] : []))))
    const merged = [...back.map(words), text].filter((s) => s !== '').join('\n')
    setText(merged)
    setCaret(merged.length)
    drafts.set(draftKey, merged)
    for (const q of back) {
      for (const [userId, label] of q.picked) picked.current.set(userId, label)
      if (q.pickedAll) pickedAll.current ??= q.pickedAll
    }
    const reply = back.find((q) => q.replyTo)?.replyTo
    if (reply && !useReplyDraft.getState().byConversation[c.id]) setReply(c.id, reply)
    const quoted = back.find((q) => q.fileQuote)?.fileQuote
    if (quoted && !useFileQuoteDraft.getState().byConversation[c.id]) setFileQuote(c.id, quoted)
    const carried = back.find((q) => q.workCard)?.workCard
    if (carried && !useWorkCardDraft.getState().byConversation[c.id]) setWorkCard(c.id, carried)
    if (back.some((q) => q.state === 'restored')) setQueueNotice('restored')
  }
  const putBackRef = useRef(putBack)
  const submitRef = useRef(submit)
  useEffect(() => {
    putBackRef.current = putBack
    submitRef.current = submit
  })
  const hasReturned = queued.some((q) => !isShownQueued(q))
  useEffect(() => {
    if (hasReturned && !editingId) putBackRef.current()
  }, [hasReturned, editingId, c.id])

  // 相机里点了「发送」、相册面板里选好就发：拍的照片 / 视频先放进附件，等它画进输入框（图片的位置也记上了）
  // 就像点了发送一样（输入框里已经打的字一起发）：还在传就收起来，传完自动发，换了会话也照发；传失败放回输入框能重试
  const sendAfterAttach = useRef(false)
  useEffect(() => {
    if (!sendAfterAttach.current) return
    sendAfterAttach.current = false
    if (!editingId) submitRef.current(true)
  })

  // 0.5.0 起的 App：相册面板由外壳原生画，选好的读回来照样放进附件马上发；弹不出来退回网页面板。
  // 0.8.2 起面板里点格子（不是圈）是看大图：放进附件不发，打开那张的大图（能左右翻、编辑），看完在输入框里发
  const openNativeSheet = () => {
    void openGallerySheet({
      room: MAX_FILES - files.length,
      lang: i18n.language,
      onPicked: (picked, tooLarge, preview) => {
        const before = draftKeys()
        if (picked.length > 0) {
          attachRef.current(picked)
          // 选好点「发送」、点格子看大图，都打开发图预览（点的格子先看那张）。新加的草稿和 picked 同样的顺序
          previewAdded(before, preview === null, preview ?? 0)
        }
        if (tooLarge !== null) setFileNotice(tooLarge >= MAX_FILE_BYTES ? 'too_large' : 'too_large_gallery')
      },
      // 0.11.0 起 App 的相机里能录视频消息：录好直接发
      onRound: (file, durationMs) => sendRound({ file, durationMs }),
      onCreate: canCreate ? setNewFile : undefined,
    }).then((shown) => {
      if (!shown) setGalleryOpen(true)
    })
  }

  const onKeyDown =(e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    // 中文输入法选字时按键是给输入法的
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (!(open && suggestions.length > 0) && moveAcrossImages(e, i)) return
    if (open && suggestions.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setHighlight((h) => (h + step + suggestions.length) % suggestions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        choose(suggestions[Math.min(highlight, suggestions.length - 1)])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(query!.start)
        return
      }
    }
    if (e.key === 'Escape' && editingId) {
      e.preventDefault()
      leaveEdit()
      return
    }
    if (e.key === 'Escape' && replyTo) {
      e.preventDefault()
      setReply(c.id, undefined)
      return
    }
    if (e.key === 'Escape' && savedQuote && !editingId) {
      e.preventDefault()
      setFileQuote(c.id, undefined)
      return
    }
    if (e.key === 'Escape' && savedCard && !editingId) {
      e.preventDefault()
      setWorkCard(c.id, undefined)
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !enterIsNewLine) {
      e.preventDefault()
      submit()
    }
  }

  /**
   * 段与段之间的按键：段首按退格删掉前面那张图、段尾按 Delete 删掉后面那张（编辑消息时图不能删，只跳过去），
   * 段首按左 / 上跳到上一段末尾，段尾按右 / 下跳到下一段开头。处理了返回 true
   */
  const moveAcrossImages = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false
    const el = e.currentTarget
    if (el.selectionStart !== el.selectionEnd) return false
    const atStart = el.selectionStart === 0
    const atEnd = el.selectionEnd === el.value.length
    const last = segments.length - 1
    const back = atStart && i > 0
    const forward = atEnd && i < last
    if (e.key === 'Backspace' && back) {
      e.preventDefault()
      if (editingId) focusAt(segStart(i) - 1)
      else removeInline(i - 1)
      return true
    }
    if (e.key === 'Delete' && forward) {
      e.preventDefault()
      if (editingId) focusAt(segStart(i + 1))
      else removeInline(i)
      return true
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') && back) {
      e.preventDefault()
      focusAt(segStart(i) - 1)
      return true
    }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && forward) {
      e.preventDefault()
      focusAt(segStart(i + 1))
      return true
    }
    return false
  }

  // 编辑消息时，夹在字中间的是那条消息里的图片
  const editImages = editingMsg ? (editingMsg.attachments ?? []).filter((a) => a.image) : []

  const listId = `${id}-mentions`
  const showList = open && suggestions.length > 0

  return (
    <>
    {/* 不用 <form>：iPhone 的 Safari 看到表单里的输入框，会在键盘上面多出一条自动填充（密码、银行卡、地址），聊天用不着 */}
    <div className={`composer${expanded ? ' is-expanded' : ''}`}>
      {showList && (
        <MentionList id={listId} suggestions={suggestions} highlight={highlight} onHighlight={setHighlight} onChoose={choose} />
      )}
      {emojiOpen && (
        <ComposerEmojiPanel
          focusSearch={false}
          onPick={insertEmoji}
          onClose={closeEmoji}
          footer={panelSwitch('emoji')}
          phone={mobile ? { searching: emojiSearch, onSearchDone: endEmojiSearch } : undefined}
        />
      )}
      {stickers === 'panel' && (
        <StickerPanel
          onPick={sendSticker}
          onClose={closePanel}
          footer={panelSwitch('stickers')}
        />
      )}
      {editingMsg && (
        <div className="reply-bar is-edit">
          <PencilIcon width={16} height={16} aria-hidden="true" className="reply-bar-icon" />
          <div className="reply-bar-text">
            <span className="reply-bar-title">{t('chat.editingMessage')}</span>
            <span className="reply-bar-body">{plainText(editingMsg.body)}</span>
          </div>
          <button
            type="button"
            className="icon-button icon-button-small"
            aria-label={t('chat.cancelEdit')}
            title={t('chat.cancelEdit')}
            onClick={leaveEdit}
          >
            <CloseIcon />
          </button>
        </div>
      )}
      {replyTo && !editingMsg && (
        <div className="reply-bar">
          <div className="reply-bar-text">
            <span className="reply-bar-title name-clip" title={replyingTo}>
              {replyingTo}
            </span>
            <span className="reply-bar-body">{replyText}</span>
          </div>
          {!replyTo.sticker && quoteThumbUrl(replyTo.attachments?.[0]) && (
            <img className="reply-bar-thumb" src={quoteThumbUrl(replyTo.attachments?.[0]) ?? undefined} alt="" decoding="async" />
          )}
          <button
            type="button"
            className="icon-button icon-button-small"
            aria-label={t('chat.cancelReply')}
            title={t('chat.cancelReply')}
            onClick={() => {
              setReply(c.id, undefined)
              input()?.focus()
            }}
          >
            <CloseIcon />
          </button>
        </div>
      )}
      {savedQuote?.attachment && !editingMsg && (
        <div className="reply-bar">
          <FileBadgeIcon file={savedQuote.attachment} />
          <div className="reply-bar-text">
            <span className="reply-bar-title name-clip" title={savedQuote.attachment.fileName}>{savedQuote.attachment.fileName}</span>
            <span className="reply-bar-body">{quotePlace(savedQuote, t)}</span>
          </div>
          <button type="button" className="icon-button icon-button-small" aria-label={t('openFile.removeQuote')} title={t('openFile.removeQuote')}
            onClick={() => {
              setFileQuote(c.id, undefined)
              input()?.focus()
            }}>
            <CloseIcon />
          </button>
        </div>
      )}
      {savedCard && !editingMsg && (
        <div className="reply-bar work-card-bar">
          <WorkCardView card={savedCard} brief />
          <button type="button" className="icon-button icon-button-small" aria-label={t('work.dropCard')} title={t('work.dropCard')}
            onClick={() => {
              setWorkCard(c.id, undefined)
              input()?.focus()
            }}>
            <CloseIcon />
          </button>
        </div>
      )}
      {!editingMsg && !recording && (
        <ComposerLinkPreview preview={link.preview} loading={link.loading} onDismiss={() => {
          link.dismiss()
          input()?.focus()
        }} />
      )}
      {!editingMsg && !recording && (
        <PasteCopiedImage
          mobile={mobile}
          onPaste={(file) => attachAndPreview([file])}
          // 电脑上点了 × 接着打字（和引用条一样）；手机上不弹键盘
          onDismiss={() => {
            if (!mobile) input()?.focus()
          }}
        />
      )}
      {photoTiles.length > 0 && !editingMsg && (
        <ul className="composer-photos" aria-label={t('chat.photosCount', { count: photoTiles.length })}>
          {photoTiles.map((f) => (
            <PhotoTile key={f.key} draft={f} conversationId={c.id} onView={() => setViewingPhoto(f.key)} onEdit={() => editDraft(f.key)} />
          ))}
          {photoTiles.some(hasCompressedCopy) && <li className="composer-photos-original"><KeepOriginal drafts={files} conversationId={c.id} /></li>}
        </ul>
      )}
      {fileChips.length > 0 && !editingMsg && (
        <ul className="composer-files" aria-label={t('chat.filesCount', { count: fileChips.length })}>
          {fileChips.map((f) => (
            <FileChip key={f.key} draft={f} conversationId={c.id} onEdit={() => editDraft(f.key)}
              onView={() => setViewingPhoto(f.key)} />
          ))}
        </ul>
      )}
      {viewingPhoto && (
        <DraftPhotoViewer
          drafts={sendPreview ? previewable : photos}
          currentKey={viewingPhoto}
          onShow={setViewingPhoto}
          onEdit={(key, tool) => {
            setViewingPhoto(null)
            editDraft(key, tool)
          }}
          preview={sendPreview ? {
            captions,
            onCaption: (key, value) => writeCaptions({ ...captions, [key]: withoutMarks(value) }),
            onEmoji: (key, emoji) => {
              useRecentEmoji.getState().use(emoji)
              writeCaptions({ ...captions, [key]: (captions[key] ?? '') + emoji })
            },
            suggest,
            onMention: pick,
            enterSends: !enterIsNewLine,
            focusCaption: !enterIsNewLine || narrowPc,
            onRemove: (key) => {
              const left = previewable.filter((f) => f.key !== key)
              removeDraft(c.id, key)
              const at = previewable.findIndex((f) => f.key === key)
              const next = left[Math.min(at, left.length - 1)]
              // 去掉的那张写的说明跟着没；只有它写了字时字留着，归接着看的那张，免得打好的字丢了
              const { [key]: words = '', ...others } = captions
              const alone = Object.values(others).every((s) => s.trim() === '')
              if (next) writeCaptions(alone ? { ...others, [next.key]: words } : others, captionItems.filter((i) => i.key !== key))
              else update(words)
              if (next) setViewingPhoto(next.key)
              else closePhoto()
            },
            onAdd: files.length < MAX_FILES ? () => {
              // 先把每张的说明写到它自己下面：加了新的以后还分得清是谁的
              writeCaptions(captions)
              closePhoto()
              onPlus()
            } : undefined,
            // 预览里接着粘贴：加在最后，预览翻到新粘的那张，接着写它的说明
            onPasteFiles: (list) => {
              setSavedCaptions(captions)
              const own = mergeCaptions(captionItems, captions)
              attachAndPreview(list, own.length, own)
            },
            onSend: () => {
              closePhoto()
              submitParts(captionParts)
            },
            canSend: files.length > 0 && !brokenFile && !tooManyFiles && captionParts.every((p) => p.text.length <= MAX),
            options: <KeepOriginal drafts={files} conversationId={c.id} />,
            reply: replyTo && !editingMsg ? { title: replyingTo, text: replyText, onCancel: () => setReply(c.id, undefined) } : undefined,
          } : undefined}
          onClose={closePhoto}
        />
      )}
      {editing && (
        // 电脑上铺在聊天区域里（和发图预览同一块地方），像预览换成了编辑，不是再弹一个框
        <InChatPane enabled={!mobile}>
          {(pane) => (
            <Suspense fallback={null}>
              <ImageEditor
                file={editing.file}
                initialTool={editing.tool}
                place={pane}
                onClose={() => {
                  setEditing(null)
                  afterEdit(editing.key)
                }}
                onDone={(edited) => {
                  setFileNotice(replaceDraftFile(c.id, editing.key, edited))
                  setEditing(null)
                  afterEdit(editing.key)
                }}
              />
            </Suspense>
          )}
        </InChatPane>
      )}
      {editingVideo && (
        // 和图片编辑器一样：电脑上铺在聊天区域里
        <InChatPane enabled={!mobile}>
          {(pane) => (
            <Suspense fallback={null}>
              <VideoEditor
                src={editingVideo.url}
                initial={editingVideo.initial}
                place={pane}
                onClose={() => {
                  closeVideoEditor()
                  afterEdit(editingVideo.key)
                }}
                onDone={(edit) => {
                  setVideoEdit(c.id, editingVideo.key, edit)
                  closeVideoEditor()
                  afterEdit(editingVideo.key)
                }}
              />
            </Suspense>
          )}
        </InChatPane>
      )}
      {shot && (
        <Suspense fallback={null}>
          <ImageEditor
            file={shot}
            screenshot
            onClose={() => {
              setShot(null)
              input()?.focus()
            }}
            onDone={(file) => {
              setShot(null)
              attach([file])
            }}
            onCopied={(how) => {
              setShot(null)
              setSnipNotice(how)
              input()?.focus()
            }}
          />
        </Suspense>
      )}
      <div
        className={`composer-box${tooLong ? ' is-invalid' : ''}${recording ? ' is-recording' : ''}${recording && slide ? ' is-holding' : ''}${
          editingMsg ? ' is-editing' : ''}${tall && !recording ? ' is-tall' : ''}`}
      >
        {recording && (
          <VoiceBar
            hint={mobile ? undefined : t('chat.voiceRecordingHint')}
            phase={voice.phase}
            elapsed={voice.elapsed}
            levels={voice.levels}
            onCancel={mobile && !voiceLocked ? undefined : voice.cancel}
            slideLeft={slide?.x}
          />
        )}
        {recording && slide && (() => {
          // 按着时（像 WhatsApp）麦克风后面竖起一条，上头是打开的锁和「︿」：麦克风往上滑进去就锁定。
          // 竖条不动，越往上滑箭头越淡、锁越亮
          const style = { '--lock-progress': Math.min(1, slide.y / VOICE_LOCK_SLIDE) } as CSSProperties
          return (
            <span className="voice-lock" aria-hidden="true" style={style}>
              <LockOpenIcon />
              <ChevronUpIcon />
            </span>
          )
        })()}
        <button
          ref={plus}
          type="button"
          className={`composer-attach${mobile ? ' composer-plus' : ''}${plusMenu ? ' is-open' : ''}`}
          hidden={recording || !!editingMsg}
          aria-label={t('chat.attach')}
          title={t('chat.attach')}
          aria-haspopup={mobile ? 'dialog' : canCreate ? 'menu' : undefined}
          aria-expanded={!mobile && canCreate ? plusMenu !== null : undefined}
          onClick={onPlus}
        >
          {/* 手机上是圆形的「+」（2026-12 改版草图），电脑上是回形针 */}
          {mobile ? <PlusIcon /> : <PaperclipIcon />}
        </button>
        {plusMenu && (
          <ConvoMenu x={plusMenu.x} y={plusMenu.y} above label={t('chat.attach')} className="new-file-menu"
            items={[
              { key: 'upload', label: t('drive.uploadFiles'), icon: <UploadIcon />, onSelect: () => picker.current?.click() },
              ...NEW_FILE_KINDS.map((kind, i) => ({
                key: kind, label: t(`newFile.title.${kind}`), separated: i === 0,
                icon: <FileBadgeIcon file={{ fileName: `a.${kind}`, mimeType: NEW_FILE_TYPE[kind] }} />, onSelect: () => setNewFile(kind),
              })),
            ]}
            onClose={(back) => {
              setPlusMenu(null)
              if (back) plus.current?.focus()
            }} />
        )}
        {newFile && (
          <NewFileDialog kind={newFile} hint={newFileHint()} submitLabel={t(c.type === 'self' ? 'newFile.create' : 'newFile.send')}
            onCreate={createFile} onClose={() => setNewFile(null)} />
        )}
        {/* 手机上「+」里已经能拍照、录像（原生相册面板前两格，或者「+」菜单的圆形图标），不再单放相机按钮 */}
        {!mobile && (
          <button
            type="button"
            className="composer-attach composer-camera"
            hidden={recording || !!editingMsg}
            aria-label={t('chat.camera')}
            title={t('chat.camera')}
            onClick={openCamera}
          >
            <CameraIcon />
          </button>
        )}
        {canSnip && (
          <button
            type="button"
            className="composer-attach composer-snip"
            hidden={recording || !!editingMsg}
            aria-label={t('snip.take')}
            title={t(mac ? 'snip.takeTitleMac' : 'snip.takeTitle')}
            onClick={() => void takeScreenshot()}
          >
            <ScissorsIcon />
          </button>
        )}
        <CameraDialog
          open={cameraOpen}
          onClose={() => {
            setCameraOpen(false)
            input()?.focus()
          }}
          onUse={(file) => {
            // 加不上（太大、附件满了）就只留提示，不把框里的字单独发出去。手机上先到发图预览写说明；
            // 电脑上相机里已经看过拍的是什么、字也在输入框里打好了，点「发送」就发
            const before = draftKeys()
            if (!attach([file])) return
            if (mobile) previewAdded(before, true)
            else sendWhenAttached()
          }}
          onRound={roundAvailable ? sendRound : undefined}
          onGallery={() => (mobile ? mediaInput.current ?? picker.current : picker.current)?.click()}
          defaultFacing={mobile ? 'environment' : 'user'}
          photoOnly={!!native}
        />
        {mobile && (
          <>
            {galleryOpen && (
              <GalleryPanel
                open
                onClose={() => setGalleryOpen(false)}
                room={MAX_FILES - files.length}
                // 有相册面板的外壳都有系统相机：「拍照」「录像」格直接开相机
                onCamera={() => (systemCamera ? photoInput.current?.click() : openCamera())}
                onVideo={systemCamera ? () => videoInput.current?.click() : undefined}
                onFiles={() => picker.current?.click()}
                onSend={(picked) => {
                  const before = draftKeys()
                  attach(picked)
                  previewAdded(before, true)
                }}
              />
            )}
            {/* 一层就到（像 WhatsApp 的一排圆形图标）：拍照、录像直接开相机，不再弹第二层「拍照 / 录像 / 从相册选」。
                旧外壳没有系统相机，WebView 里录的视频是黑的，就没有「录像」 */}
            <Sheet open={attachMenu} onClose={() => setAttachMenu(false)} side="bottom" label={t('chat.attach')}>
              <div className="attach-grid">
                <button type="button" className="attach-tile" onClick={(e) => pickFromSheet(e.currentTarget, mediaInput.current)}>
                  <span className="attach-tile-icon is-photos">
                    <GalleryIcon />
                  </span>
                  <span className="attach-tile-label">{t('chat.attachPhotos')}</span>
                </button>
                <button
                  type="button"
                  className="attach-tile"
                  onClick={(e) => pickFromSheet(e.currentTarget, systemCamera ? photoInput.current : openCamera)}
                >
                  <span className="attach-tile-icon is-camera">
                    <CameraIcon />
                  </span>
                  <span className="attach-tile-label">{t('chat.attachCamera')}</span>
                </button>
                {systemCamera && (
                  <button type="button" className="attach-tile" onClick={(e) => pickFromSheet(e.currentTarget, videoInput.current)}>
                    <span className="attach-tile-icon is-video">
                      <VideoIcon />
                    </span>
                    <span className="attach-tile-label">{t('chat.attachVideo')}</span>
                  </button>
                )}
                <button type="button" className="attach-tile" onClick={(e) => pickFromSheet(e.currentTarget, picker.current)}>
                  <span className="attach-tile-icon is-files">
                    <FileIcon />
                  </span>
                  <span className="attach-tile-label">{t('chat.attachFiles')}</span>
                </button>
                {/* 手机浏览器：输入框长按不给粘贴图片，这里读剪贴板（浏览器先问一次让不让读）。App 里由输入框上方那条管 */}
                {!native && canReadImage() && (
                  <button type="button" className="attach-tile" onClick={(e) => pickFromSheet(e.currentTarget, pasteFromClipboard)}>
                    <span className="attach-tile-icon is-paste">
                      <CopyIcon />
                    </span>
                    <span className="attach-tile-label">{t('chat.attachPaste')}</span>
                  </button>
                )}
              </div>
              {canCreate && (
                <>
                  <p className="attach-section">{t(c.type === 'self' ? 'newFile.create' : 'newFile.section')}</p>
                  <div className="attach-grid is-new">
                    {NEW_FILE_KINDS.map((kind) => (
                      <button key={kind} type="button" className="attach-tile" onClick={(e) => pickFromSheet(e.currentTarget, () => setNewFile(kind))}>
                        <span className={`attach-tile-icon is-${kind}`}>{NEW_FILE_ICONS[kind]}</span>
                        <span className="attach-tile-label">{t(`newFile.kind.${kind}`)}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </Sheet>
            <input
              ref={mediaInput}
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              tabIndex={-1}
              aria-label={t('gallery.photosAndVideos')}
              onChange={(e) => {
                const before = draftKeys()
                if (e.target.files) attach(e.target.files)
                e.target.value = ''
                previewAdded(before, false)
              }}
            />
          </>
        )}
        {systemCamera && (
          <>
            <Sheet open={cameraSheet} onClose={() => setCameraSheet(false)} side="bottom" label={t('chat.camera')}>
              <div className="me-list">
                <button type="button" className="me-row" onClick={(e) => pickFromSheet(e.currentTarget, photoInput.current)}>
                  <CameraIcon />
                  {t('chat.cameraTakePhoto')}
                </button>
                <button type="button" className="me-row" onClick={(e) => pickFromSheet(e.currentTarget, videoInput.current)}>
                  <VideoIcon />
                  {t('chat.cameraRecordVideo')}
                </button>
              </div>
            </Sheet>
            {[
              { ref: photoInput, accept: 'image/*', capture: true, label: t('chat.cameraTakePhoto') },
              { ref: videoInput, accept: 'video/*', capture: true, label: t('chat.cameraRecordVideo') },
            ].map(({ ref, accept, capture, label }) => (
              <input
                key={accept}
                ref={ref}
                type="file"
                accept={accept}
                capture={capture ? 'environment' : undefined}
                hidden
                tabIndex={-1}
                aria-label={label}
                onChange={(e) => {
                  const picked = e.target.files ? [...e.target.files] : []
                  e.target.value = ''
                  if (picked.length === 0) return
                  const before = draftKeys()
                  attach(picked)
                  previewAdded(before, false)
                  // 系统相机拍的已经存在相册里：视频太大没加上时说一声原视频在哪
                  if (capture && picked.some((f) => f.type.startsWith('video/') && f.size > MAX_FILE_BYTES)) setSavedInGallery(true)
                }}
              />
            ))}
          </>
        )}
        <button
          type="button"
          className={`composer-attach composer-emoji${emojiOpen || (mobile && stickers === 'panel') ? ' is-open' : ''}`}
          hidden={recording}
          aria-label={t(mobilePanelOpen ? 'chat.showKeyboard' : mobile && !editingMsg ? 'chat.emojiAndStickers' : 'chat.emojiPanel')}
          title={t(mobilePanelOpen ? 'chat.showKeyboard' : mobile && !editingMsg ? 'chat.emojiAndStickers' : 'chat.emojiPanel')}
          aria-expanded={emojiOpen || (mobile && stickers === 'panel')}
          aria-haspopup="dialog"
          // 按下时不让输入框失去焦点：光标还在原处，表情插得进去
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (mobile) {
              // 手机上这一个按钮管两个面板：开着哪个都关掉，都没开就开上次看的（编辑消息时只有表情）。
              // 像 Telegram：面板和键盘二选一。开面板时收起键盘（不然两样叠在一起，面板只剩一条缝）；
              // 面板开着时按钮是键盘图标，点了关面板、弹出键盘接着打字
              if (mobilePanelOpen) {
                setEmojiOpen(false)
                closePanel()
                input()?.focus()
              } else {
                if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.composer-editor')) {
                  document.activeElement.blur()
                }
                if (lastPanel.current === 'stickers' && !editingMsg) setStickers('panel')
                else setEmojiOpen(true)
              }
              return
            }
            setStickers('closed')
            setEmojiOpen((o) => !o)
          }}
        >
          {mobilePanelOpen ? <KeyboardIcon /> : <SmileIcon />}
        </button>
        {!mobile && <button
          type="button"
          className={`composer-attach composer-sticker${stickers === 'panel' ? ' is-open' : ''}`}
          hidden={recording || !!editingMsg}
          aria-label={t('stickers.open')}
          title={t('stickers.open')}
          aria-expanded={stickers === 'panel'}
          aria-haspopup="dialog"
          onClick={() => {
            setEmojiOpen(false)
            setStickers((s) => (s === 'panel' ? 'closed' : 'panel'))
          }}
        >
          <StickerIcon />
        </button>}
        {!mobile && !c.parentId && (
          <button
            type="button"
            className="composer-attach composer-meeting"
            hidden={recording || !!editingMsg}
            aria-label={t('details.newMeeting')}
            title={t('details.newMeeting')}
            onClick={() => setMeetingOpen(true)}
          >
            <CalendarPlusIcon />
          </button>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files) attachAndPreview(e.target.files)
            e.target.value = ''
          }}
        />
        <label htmlFor={`${id}-input`} className="visually-hidden">
          {placeholder}
        </label>
        {expanded && (
          // 展开后没有标题栏，字占满整屏；收起在卡片右下角，表情旁边
          <button type="button" className="composer-collapse" aria-label={t('chat.collapseComposer')} title={t('chat.collapseComposer')}
            onMouseDown={(e) => e.preventDefault()} onClick={collapse}>
            <MinimizeIcon />
          </button>
        )}
        {mobile && overflowing && !expanded && !recording && !!navigator && (
          <button type="button" className="composer-expand" aria-label={t('chat.expandComposer')} title={t('chat.expandComposer')}
            onMouseDown={(e) => e.preventDefault()} onClick={expand}>
            <MaximizeIcon />
          </button>
        )}
        <div className="composer-editor" ref={editorEl} hidden={recording}>
          {segments.map((segment, i) => {
            const start = segStart(i)
            const draft = editingMsg ? undefined : inlineDrafts[i - 1]
            const sent = editingMsg ? editImages[i - 1] : undefined
            return (
              <Fragment key={i}>
                {i > 0 && draft && (
                  <InlineDraft
                    draft={draft}
                    onRemove={() => removeInline(i - 1)}
                    onEdit={() => editDraft(draft.key)}
                    onView={() => setViewingPhoto(draft.key)}
                    onRetry={() => retryUpload(c.id, draft.key)}
                  />
                )}
                {i > 0 && sent && (
                  <span className="composer-inline">
                    <img src={sent.thumbnail ? thumbnailUrl(sent.id) : fileUrl(sent.id)} alt={sent.fileName} />
                  </span>
                )}
                <div className="composer-field">
                  {emojiShown[i] && <EmojiMirror text={segment} />}
                  <textarea
                    id={i === 0 ? `${id}-input` : undefined}
                    ref={(el) => {
                      segRefs.current[i] = el
                    }}
                    rows={1}
                    // 图片前面没字的一段（比如贴进空输入框的图上面）收成一条细缝，不白占一行；点进去或按方向键过来才撑开
                    className={[segment === '' && i < segments.length - 1 && 'is-gap', emojiShown[i] && 'has-emoji'].filter(Boolean).join(' ') || undefined}
                    value={segment}
                    placeholder={segments.length === 1 ? placeholder : undefined}
                    aria-label={i === 0 ? undefined : placeholder}
                    // 手机上一进会话就聚焦会弹出键盘、挡住半屏消息：等用户自己点输入框
                    autoFocus={i === 0 && autoFocus && !mobile}
                    // 手机键盘右下角显示换行键，不是「发送」
                    enterKeyHint={enterIsNewLine ? 'enter' : 'send'}
                    // 不要浏览器的自动填充（以前填过的字、通讯录）
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={showList}
                    aria-controls={showList ? listId : undefined}
                    aria-activedescendant={showList ? `${listId}-${highlight}` : undefined}
                    aria-autocomplete="list"
                    aria-describedby={showHint ? `${id}-hint` : undefined}
                    aria-invalid={tooLong || undefined}
                    onChange={(e) => {
                      const value = withoutMarks(e.target.value)
                      // 一行放不下了（scrollHeight 已经是新字的高度）就展开；从空开始打字时先收回
                      const grew = e.target.scrollHeight > 44
                      setWrapped((w) => grew || (w && text !== ''))
                      update([...segments.slice(0, i), value, ...segments.slice(i + 1)].join(IMAGE_MARK), start + e.target.selectionStart)
                    }}
                    onSelect={(e) => setCaret(start + e.currentTarget.selectionStart)}
                    onScroll={(e) => syncMirror(e.currentTarget)}
                    onKeyDown={(e) => onKeyDown(e, i)}
                    onPaste={(e) => onPaste(e, i)}
                    onBlur={() => query && setDismissed(query.start)}
                    onFocus={(e) => {
                      lastFocused.current = e.currentTarget
                      // 手机上点输入框弹出键盘：表情、贴纸面板让位（像 Telegram，两样不同时出来）
                      if (mobilePanelOpen) {
                        setEmojiOpen(false)
                        closePanel()
                      }
                      fitHeights([e.currentTarget])
                      setCaret(start + e.currentTarget.selectionStart)
                      setDismissed(null)
                    }}
                  />
                </div>
              </Fragment>
            )
          })}
        </div>
        {editingMsg ? (
          // 编辑时右边是「保存」
          <button
            type="button"
            onClick={() => submit()}
            className="composer-send is-save"
            disabled={!body || tooLong || saving}
            aria-label={t('chat.save')}
            title={t('chat.save')}
          >
            <CheckIcon />
          </button>
        ) : recording && (!mobile || voiceLocked) ? (
          // 电脑上、手机上锁定后：录音时右边是「发送」，点了停下发出去
          <button
            type="button"
            className="composer-send"
            disabled={voice.phase !== 'recording'}
            aria-label={t('chat.voiceSend')}
            title={t('chat.voiceSend')}
            onClick={voice.finish}
          >
            <ArrowUpIcon />
          </button>
        ) : showMic || recording ? (
          // 手机上按住的就是这个按钮：录音时它不能换掉，不然手指松开时收不到事件
          <button
            type="button"
            className={`composer-send composer-mic${micAvailable ? '' : ' is-unavailable'}${slide ? ' is-holding' : ''}`}
            style={slide ? { '--slide-x': `${-slide.x}px`, '--slide-y': `${-slide.y}px` } as CSSProperties : undefined}
            disabled={voiceSending}
            aria-label={mobile ? t('chat.voiceHold') : t('chat.voiceRecord')}
            title={mobile ? t('chat.voiceHold') : t('chat.voiceRecord')}
            onClick={() => {
              if (!mobile) void voice.start()
            }}
            onContextMenu={(e) => mobile && e.preventDefault()}
            onPointerDown={(e) => {
              if (!mobile || e.button !== 0) return
              e.preventDefault()
              e.currentTarget.setPointerCapture?.(e.pointerId)
              holdStart.current = { x: e.clientX, y: e.clientY, at: Date.now() }
              setSlide({ x: 0, y: 0 })
              setVoiceLocked(false)
              setHintAtPress(showHint)
              void voice.start()
            }}
            onPointerMove={(e) => {
              const start = holdStart.current
              if (!start) return
              const left = Math.max(0, start.x - e.clientX)
              const up = Math.max(0, start.y - e.clientY)
              if (left >= VOICE_CANCEL_SLIDE) {
                // 滑到头马上不发了，不用等松手（像 WhatsApp）
                endHold()
                voice.cancel()
              } else if (up >= VOICE_LOCK_SLIDE) {
                endHold()
                setVoiceLocked(true)
              } else {
                // 按钮跟着手指走，只走一个方向：往左或往上
                setSlide(left >= up ? { x: left, y: 0 } : { x: 0, y: up })
              }
            }}
            onPointerUp={() => {
              const start = holdStart.current
              if (!start) return
              endHold()
              if (Date.now() - start.at < MIN_VOICE_MS) {
                // 点一下就松开：不录，告诉他要按住（麦克风用不了时原因已经写在下面了）
                voice.cancel()
                if (micAvailable) voice.setProblem('hold')
              } else voice.finish()
            }}
            onPointerCancel={() => {
              if (!holdStart.current) return
              endHold()
              voice.cancel()
            }}
          >
            <MicIcon />
          </button>
        ) : (
          <>
          {/* 手机上在缩略图那一排后面 */}
          {!mobile && <KeepOriginal drafts={files} conversationId={c.id} />}
          <button
            type="button"
            // 按下时不让输入框失去焦点：手机上键盘不收起，发完接着打字（像 Telegram、微信）
            onPointerDown={() => {
              typingAtPress.current = !!document.activeElement?.closest('.composer-editor')
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const typing = typingAtPress.current || !!document.activeElement?.closest('.composer-editor')
              typingAtPress.current = false
              submit()
              // 有的浏览器还是把焦点挪走了：键盘本来开着就放回输入框（还在这次点击里，iOS 才肯弹键盘）
              if (typing && !document.activeElement?.closest('.composer-editor')) input()?.focus()
            }}
            className="composer-send"
            disabled={!canSend}
            aria-label={t('chat.send')}
            title={uploading ? t('chat.sendWhenUploaded') : t('chat.send')}
          >
            <ArrowUpIcon />
          </button>
          </>
        )}
      </div>
      {/* 电脑上录音时那句提示写在录音条里（VoiceBar 的 hint），不和声波叠在一起 */}
      {showHint && (mobile || !recording) && (
        <p className="composer-hint" id={`${id}-hint`}>
          {editingMsg && editError ? (
            <span className="composer-over" role="alert">
              {errorMessage(editError, t)}
            </span>
          ) : editingMsg && text.length <= MAX - 500 ? (
            t('chat.editHint')
          ) : recording ? (
            <span role="status">
              {voiceLocked ? t('chat.voiceRecordingHint') : t('chat.voiceReleaseSend')}
            </span>
          ) : failedRound ? (
            <RoundNotice problem="send_failed" onRetry={() => sendRound(failedRound)} onDismiss={() => setFailedRound(null)} />
          ) : failedVoice ? (
            <VoiceNotice problem="send_failed" onRetry={() => sendVoice(failedVoice)} onDismiss={() => setFailedVoice(null)} />
          ) : voice.problem ? (
            <VoiceNotice problem={voice.problem} onDismiss={() => voice.setProblem(null)} />
          ) : voiceSending ? (
            t('chat.voiceSending')
          ) : text.length > MAX - 500 ? (
            <span className={tooLong ? 'composer-over' : undefined}>{t('chat.charCount', { count: text.length, max: MAX })}</span>
          ) : snipNotice ? (
            <span className={snipNotice === 'insecure' || snipNotice === 'failed' ? 'composer-over voice-notice' : undefined} role="status">
              {t(`snip.notice.${snipNotice}${mac && (snipNotice === 'insecure' || snipNotice === 'failed') ? 'Mac' : ''}`)}
              {(snipNotice === 'insecure' || snipNotice === 'failed') && (
                <button type="button" className="link-button" onClick={() => setSnipNotice(null)}>
                  {t('snip.noticeDismiss')}
                </button>
              )}
            </span>
          ) : clipNotice ? (
            <span className="composer-over voice-notice" role="status">
              {t(clipNotice === 'none' ? 'chat.pasteNoImage' : 'chat.pasteDenied')}
              <button type="button" className="link-button" onClick={() => setClipNotice(null)}>
                {t('chat.voiceDismiss')}
              </button>
            </span>
          ) : queueNotice ? (
            <span className="composer-over voice-notice" role="alert">
              {t('chat.queuedRestored')}
              <button type="button" className="link-button" onClick={() => setQueueNotice(null)}>
                {t('chat.voiceDismiss')}
              </button>
            </span>
          ) : fileNotice || tooManyFiles ? (
            <span className="composer-over" role="status">
              {fileNotice === 'too_large_gallery'
                ? t('gallery.tooLarge', { max: formatSize(MAX_GALLERY_BYTES, i18n.language) })
                : fileNotice === 'drag_failed'
                ? t('chat.dragFailed')
                : t(fileNotice === 'too_large' ? (savedInGallery ? 'chat.tooLargeSavedVideo' : 'chat.tooLarge') : 'chat.tooMany')}
            </span>
          ) : uploading ? (
            t('chat.sendWhenUploaded')
          ) : (
            <span className="composer-hint-keys">{t(c.type === 'channel' ? 'chat.composerHintChannel' : 'chat.composerHint')}</span>
          )}
        </p>
      )}
    </div>
    {/* 新建会议放在输入框外面：它自己也有 <form>，套在输入框的表单里，点「发送邀请」整页会刷新、会议没存上 */}
    {meetingOpen && (
      <EventDialog initialConversationId={c.id} onClose={() => setMeetingOpen(false)} onSaved={() => setMeetingOpen(false)} />
    )}
    </>
  )
}

/**
 * 输入框上方一个待发的附件：图片显示本地预览（点了整屏放大看，笔是编辑），视频显示第一帧（点了先看一遍），其他显示文件图标；
 * 上传中有进度条（大视频先在本机压缩，写「压缩中」，进度条是压缩的）
 */
function FileChip({ draft: f, conversationId, onEdit, onView }: {
  draft: AttachmentDraft
  conversationId: string
  onEdit: () => void
  onView: () => void
}) {
  const { t, i18n } = useTranslation()
  const [watching, setWatching] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const percent = Math.round(f.progress * 100)
  const meta =
    f.processing ? t('chat.videoProcessing')
    : f.status === 'uploading'
      ? f.waiting ? t('chat.uploadWaiting') : t('chat.uploading', { percent })
      : f.status === 'failed'
        ? t('chat.uploadFailed', { reason: errorMessage(new ApiError(0, f.errorCode ?? 'unknown'), t) })
        : seconds > 0 ? `${formatSize(f.size, i18n.language)} · ${formatClock(seconds * 1000)}` : formatSize(f.size, i18n.language)
  return (
    <li className={`composer-file is-${f.status}`}>
      {isVideoDraft(f) ? (
        <button type="button" className="composer-file-thumb is-video" aria-label={t('chat.previewVideo', { name: f.name })}
          title={t('chat.previewVideo', { name: f.name })} onClick={() => setWatching(true)}>
          <DraftVideoThumb url={f.previewUrl!} onDuration={setSeconds} />
        </button>
      ) : isPhotoDraft(f) ? (
        <button type="button" className="composer-file-thumb" aria-label={t('chat.openImage', { name: f.name })}
          title={t('chat.openImage', { name: f.name })} onClick={onView}>
          <img src={f.previewUrl!} alt="" />
        </button>
      ) : (
        <span className="composer-file-thumb" aria-hidden="true">
          {f.previewUrl ? <img src={f.previewUrl} alt="" /> : <FileIcon width={20} height={20} />}
        </span>
      )}
      {watching && f.previewUrl && (
        <DraftVideoPreview name={f.name} url={f.previewUrl} onClose={() => setWatching(false)} onEdit={() => {
          setWatching(false)
          onEdit()
        }} />
      )}
      <span className="composer-file-text">
        <span className="composer-file-name">{f.name}</span>
        <span className="composer-file-meta" role={f.status === 'failed' ? 'alert' : undefined}>
          {meta}
        </span>
      </span>
      {((isEditableImage(f.type) && f.previewUrl) || isVideoDraft(f)) && (
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t(isVideoDraft(f) ? 'chat.editVideo' : 'snip.edit', { name: f.name })}
          title={t(isVideoDraft(f) ? 'chat.editVideo' : 'snip.edit', { name: f.name })}
          onClick={onEdit}
        >
          <PencilIcon />
        </button>
      )}
      {f.status === 'failed' && (
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t('chat.retryUpload')}
          title={t('chat.retryUpload')}
          onClick={() => retryUpload(conversationId, f.key)}
        >
          <UndoIcon />
        </button>
      )}
      <button
        type="button"
        className="icon-button icon-button-small"
        aria-label={t('chat.removeFile', { name: f.name })}
        title={t('chat.removeFile', { name: f.name })}
        onClick={() => removeDraft(conversationId, f.key)}
      >
        <CloseIcon />
      </button>
      {f.status === 'uploading' && (
        <span className="composer-file-progress" style={{ width: `${percent}%` }}
          aria-hidden="true" />
      )}
    </li>
  )
}

/**
 * 手机上输入框上面那排待发照片里的一张：小方块，右上角 × 去掉；照片点一下整屏看（能放大看细节，顶栏有「编辑」），视频点了先看一遍。
 * 上传中底下有进度条，传失败了盖一层，点了重试
 */
function PhotoTile({ draft: f, conversationId, onView, onEdit }: {
  draft: AttachmentDraft
  conversationId: string
  onView: () => void
  /** 视频：预览里的「剪辑」 */
  onEdit: () => void
}) {
  const { t } = useTranslation()
  const [watching, setWatching] = useState(false)
  const percent = Math.round(f.progress * 100)
  const failed = f.status === 'failed'
  const video = isVideoDraft(f)
  return (
    <li className={`composer-photo is-${f.status}`}>
      {failed ? (
        <button type="button" className="composer-photo-open" aria-label={t('chat.retryUpload')}
          onClick={() => retryUpload(conversationId, f.key)}>
          {f.previewUrl && (video ? <DraftVideoThumb url={f.previewUrl} /> : <img src={f.previewUrl} alt="" />)}
          <span className="composer-photo-failed" role="alert" aria-label={t('chat.uploadFailed', {
            reason: errorMessage(new ApiError(0, f.errorCode ?? 'unknown'), t),
          })}>
            <UndoIcon />
          </span>
        </button>
      ) : video ? (
        <button type="button" className="composer-photo-open" aria-label={t('chat.previewVideo', { name: f.name })}
          onClick={() => setWatching(true)}>
          <DraftVideoThumb url={f.previewUrl!} showTime />
        </button>
      ) : isPhotoDraft(f) ? (
        <button type="button" className="composer-photo-open" aria-label={t('chat.openImage', { name: f.name })} onClick={onView}>
          <img src={f.previewUrl!} alt="" />
        </button>
      ) : (
        <span className="composer-photo-open">{f.previewUrl && <img src={f.previewUrl} alt={f.name} />}</span>
      )}
      <button
        type="button"
        className="composer-photo-remove"
        aria-label={t('chat.removeFile', { name: f.name })}
        onClick={() => removeDraft(conversationId, f.key)}
      >
        <CloseIcon width={12} height={12} />
      </button>
      {watching && f.previewUrl && (
        <DraftVideoPreview name={f.name} url={f.previewUrl} onClose={() => setWatching(false)} onEdit={() => {
          setWatching(false)
          onEdit()
        }} />
      )}
      {f.processing && <span className="composer-photo-processing">{t('chat.videoProcessingShort')}</span>}
      {f.status === 'uploading' && (
        <span className="composer-photo-progress" role="progressbar"
          aria-label={f.processing ? t('chat.videoProcessing') : f.waiting ? t('chat.uploadWaiting') : t('chat.uploading', { percent })}
          aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percent}%` }} />
        </span>
      )}
    </li>
  )
}

/** 输入框的每一段跟着内容长高 */
/** 每一段上次量高度时的字数和宽度：字变少或宽度变了才要先设 auto 量（会变矮），否则只往高里长，不动滚动位置 */
const fitted = new WeakMap<HTMLTextAreaElement, { length: number; width: number }>()

function fitHeights(list: (HTMLTextAreaElement | null)[]) {
  for (const el of list) {
    if (!el?.isConnected) continue
    // 先设 auto 量高度时输入区会瞬间变矮，外面能滚的那一层（字多时出滚动条）会被拉回上面：量完把滚动位置放回去。
    // 手机上一段字时 textarea 自己滚（样式里有 max-height），它自己的滚动位置也要放回去。
    // 只在字变少时这样量：每打一个字都缩一下再撑开、挪滚动位置，安卓的输入法会把光标画到别的地方
    const box = el.closest<HTMLElement>('.composer-editor')
    const top = box?.scrollTop ?? 0
    const ownTop = el.scrollTop
    const last = fitted.get(el)
    const shrunk = !last || el.value.length < last.length || el.clientWidth !== last.width || el.style.height === ''
    fitted.set(el, { length: el.value.length, width: el.clientWidth })
    if (shrunk) {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight}px`
      if (el.scrollTop !== ownTop) el.scrollTop = ownTop
    } else if (el.scrollHeight > el.offsetHeight) {
      el.style.height = `${el.scrollHeight}px`
    }
    syncMirror(el)
    if (!box) continue
    if (box.scrollTop !== top) box.scrollTop = top
    // 在最后打字（光标在这一段末尾）：新长出来的一行要露出来，不被下边挡住
    if (document.activeElement === el && el.selectionEnd === el.value.length) {
      const below = el.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom
      if (below > 0) box.scrollTop += below
    }
  }
}

/** 表情那一层（textarea 前面）跟着 textarea 自己的滚动走 */
function syncMirror(el: HTMLTextAreaElement) {
  const mirror = el.previousElementSibling
  if (mirror instanceof HTMLElement && mirror.scrollTop !== el.scrollTop) mirror.scrollTop = el.scrollTop
}

/** 输入框里夹在字中间的一张待发图片：直接显示本地预览，点了整屏放大看；鼠标移上去（手机上一直）有编辑、删除；上传中有进度条 */
function InlineDraft({ draft: f, onRemove, onEdit, onView, onRetry }: {
  draft: AttachmentDraft
  onRemove: () => void
  onEdit: () => void
  onView: () => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const percent = Math.round(f.progress * 100)
  return (
    <span className={`composer-inline is-${f.status}`}>
      {f.previewUrl && (
        <button type="button" className="composer-inline-open" aria-label={t('chat.openImage', { name: f.name })}
          title={t('chat.openImage', { name: f.name })} onClick={onView}>
          <img src={f.previewUrl} alt={f.name} />
        </button>
      )}
      <span className="composer-inline-tools">
        {isEditableImage(f.type) && f.previewUrl && (
          <button
            type="button"
            className="icon-button icon-button-small"
            aria-label={t('snip.edit', { name: f.name })}
            title={t('snip.edit', { name: f.name })}
            onClick={onEdit}
          >
            <PencilIcon />
          </button>
        )}
        {f.status === 'failed' && (
          <button
            type="button"
            className="icon-button icon-button-small"
            aria-label={t('chat.retryUpload')}
            title={t('chat.retryUpload')}
            onClick={onRetry}
          >
            <UndoIcon />
          </button>
        )}
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t('chat.removeFile', { name: f.name })}
          title={t('chat.removeFile', { name: f.name })}
          onClick={onRemove}
        >
          <CloseIcon />
        </button>
      </span>
      {f.status === 'uploading' && (
        <span className="composer-inline-progress" role="progressbar" aria-label={t('chat.uploading', { percent })}
          aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percent}%` }} />
        </span>
      )}
      {f.status === 'failed' && (
        <span className="composer-inline-error" role="alert">
          {t('chat.uploadFailed', { reason: errorMessage(new ApiError(0, f.errorCode ?? 'unknown'), t) })}
        </span>
      )}
    </span>
  )
}

/** 手机上按着麦克风往左滑这么远就不发了、往上滑这么远就锁定（CSS 像素） */
const VOICE_CANCEL_SLIDE = 110
const VOICE_LOCK_SLIDE = 80

/**
 * 录音时代替输入框的一条：（电脑上、手机锁定后）删除按钮、红点和计时、跟着声音跳的竖条；
 * 手机上按着时像 WhatsApp：左边闪的红色麦克风和大一点的计时，中间「左滑取消 ‹」；
 * slideLeft 是手指已经往左滑了多远（像素）：这几个字跟着往左走、越滑越淡，不被麦克风盖住
 */
function VoiceBar({ phase, elapsed, levels, hint, onCancel, slideLeft }: {
  phase: 'idle' | 'starting' | 'recording'
  elapsed: number
  levels: number[]
  /** 电脑上跟在计时后面的一句：最长多久、怎么发、怎么不发 */
  hint?: string
  onCancel?: () => void
  slideLeft?: number
}) {
  const { t } = useTranslation()
  return (
    <div className="voice-recording">
      {onCancel && (
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t('chat.voiceCancel')}
          title={t('chat.voiceCancel')}
          onClick={onCancel}
        >
          <TrashIcon />
        </button>
      )}
      {slideLeft !== undefined
        ? <MicIcon className="voice-recording-mic" aria-hidden="true" />
        : <span className="voice-recording-dot" aria-hidden="true" />}
      <span className="voice-recording-time" aria-label={t('chat.voiceRecording')}>
        {phase === 'starting' ? t('chat.voiceStarting') : formatClock(elapsed)}
      </span>
      {hint && <span className="voice-recording-hint" role="status">{hint}</span>}
      {/* 手机上按着时不画竖条（像 WhatsApp）：「‹ 左滑取消」往左走要有空地方，不叠在竖条上 */}
      <span className="voice-recording-bars" aria-hidden="true" hidden={slideLeft !== undefined}>
        {levels.map((level, i) => (
          <span key={i} style={{ height: `${Math.max(12, Math.round(level * 100))}%` }} />
        ))}
      </span>
      {slideLeft !== undefined && (
        // 外面一层占满中间、左边渐隐：字往左走到计时旁边就慢慢看不见，不叠在计时上
        <span className="voice-slide-track">
          <span
            className="voice-slide-cancel"
            style={{ opacity: 1 - Math.min(1, slideLeft / VOICE_CANCEL_SLIDE) * 0.8, '--slide-x': `${-slideLeft}px` } as CSSProperties}
          >
            {t('chat.voiceSlideCancel')}
            <ChevronLeftIcon aria-hidden="true" />
          </span>
        </span>
      )}
    </div>
  )
}

/** 录音出了问题：为什么、怎么办；没发出去的可以重试 */
function VoiceNotice({ problem, onRetry, onDismiss }: {
  problem: VoiceProblem | 'send_failed'
  onRetry?: () => void
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  return (
    <span className="composer-over voice-notice" role="status">
      {problem === 'denied' ? t(`chat.voiceProblem.denied.${currentPlatform()}`) : t(`chat.voiceProblem.${problem}`)}
      {onRetry && (
        <button type="button" className="link-button" onClick={onRetry}>
          {t('chat.voiceRetry')}
        </button>
      )}
      <button type="button" className="link-button" onClick={onDismiss}>
        {t('chat.voiceDismiss')}
      </button>
    </span>
  )
}

/** 视频消息（相机里录的）没发出去：可以重试 */
function RoundNotice({ problem, onRetry, onDismiss }: {
  problem: 'send_failed'
  onRetry?: () => void
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  return (
    <span className="composer-over voice-notice" role="status">
      {t(`chat.roundProblem.${problem}`)}
      {onRetry && (
        <button type="button" className="link-button" onClick={onRetry}>
          {t('chat.voiceRetry')}
        </button>
      )}
      <button type="button" className="link-button" onClick={onDismiss}>
        {t('chat.voiceDismiss')}
      </button>
    </span>
  )
}

/** 输入 @ 后面跟这些字的开头，也提示 @全部（英文界面是 @all） */
const MENTION_ALL_MATCH = ['all', '全部', 'quanbu', '所有人', 'suoyouren', 'everyone', '频道', 'channel', 'pindao']
