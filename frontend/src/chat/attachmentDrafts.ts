import { create } from 'zustand'
import { ApiError } from '../api/client'
import { MAX_FILE_BYTES, MAX_FILES, editVideo, fileUrl, uploadFile, type VideoEdit } from '../api/files'
import type { Attachment, FileQuote, Message, WorkCard } from '../api/types'
import { SINGLE_REQUEST_MAX } from '../api/uploads'
import { uuid } from '../lib/uuid'
import { isShellFile, type ShellFile, uploadShellFile } from '../native/shellUpload'
import {
  clearAll, clearQueuedSends, loadFor, loadQueuedSends, saveConversation, saveQueuedSends, type StoredDraft, type StoredQueuedSend,
} from './attachmentDraftStore'
import { IMAGE_MARK, bodyToSend, isInlineImage } from './inlineImages'
import { dropAllPreviews, holdPreviews } from './localPreviews'
import { useShotSuggestion } from './shotSuggestion'
import { send } from './sync'

/**
 * 输入框里还没发出去的附件。选好文件马上开始上传，发送时只带上传好的 id。
 * 放在全局：切到别的会话再回来，上传不中断，草稿也还在。
 * 还在传时也能点发送（sendDrafts）：整条消息先收起来，传完自动发出去。收起来的这条马上出现在消息列表最下面
 * （MessageList 的 PendingRow：本地预览加上传进度），传完用同一个 clientMsgId 交给 sync 的 send，就地变成「发送中」
 */
export interface AttachmentDraft {
  key: string
  name: string
  size: number
  /** 文件类型（image/png 之类），决定能不能点「编辑」 */
  type: string
  /** 图片、视频在本地先有一个预览（blob: 地址），不用等上传完：图片直接显示，视频拿第一帧当封面、点开能先看一遍 */
  previewUrl: string | null
  status: 'uploading' | 'done' | 'failed'
  /** 还没轮到（同时只传几个，见 pump），status 还是 uploading */
  waiting?: boolean
  /** 上传进度（0–1）。视频传原片，服务器再转一份小的用来播放（后端 VideoPlays） */
  progress: number
  attachment?: Attachment
  errorCode?: string
  /**
   * 发之前剪过的视频（chat/VideoEditor.tsx）：怎么剪的。原片传完以后服务器照这个剪出一个新视频（这时 processing），
   * attachment 是剪好的那个，发出去的就是它；剪好以后 previewUrl 换成剪好的（服务器上的地址）
   */
  videoEdit?: VideoEdit
  /** 传好的原片（没剪的）：换个剪法时从它再剪，不用重传 */
  source?: Attachment
  /** 服务器正在剪（status 还是 uploading） */
  processing?: boolean
  /** 勾了「原图」（chat/KeepOriginal.tsx）：原片一直留着，不在 7 天后换成压缩版。整条消息一起算，有一个是就都是 */
  original?: boolean
}

/** 点发送那一刻输入框里的东西 */
export interface OutgoingDraft {
  /** 输入框里的字（图片的位置是 IMAGE_MARK），发的时候再整理成正文；放回输入框时原样放回 */
  text: string
  replyTo: Message | null
  /** 从候选里选过、正文里还留着名字的人：[userId, '@名字'] */
  picked: [string, string][]
  /** @all 用的那个写法，没 @ 是 null */
  pickedAll: string | null
  /** 点了链接卡片的 ×：这条不带卡片 */
  noLinkPreview?: boolean
  /** 引用的文件位置 */
  fileQuote?: FileQuote
  workCard?: WorkCard
}

/**
 * 点了发送、文件还没传完的一条消息：输入框里的附件挪到这里接着传，传完自动发出去。
 * waiting：等着传完（列表里是「上传中」的气泡）；failed：有文件没传上，没发（列表里是没发出去的气泡，能重试、放回输入框、删除）；
 * cancelled：点了「取消」或「放回输入框」；restored：刷新前还在等的（不自动发）。后两种等这个会话的输入框拿回去（字、回复、附件放回输入框）
 */
export interface QueuedSend extends OutgoingDraft {
  /** 也是发出去时的 clientMsgId：「上传中」的气泡和之后「发送中」的是同一条 */
  id: string
  conversationId: string
  drafts: AttachmentDraft[]
  state: 'waiting' | 'failed' | 'cancelled' | 'restored'
  /** 点发送的时间，气泡上显示的就是它 */
  createdAt: string
}

/** 在消息列表里画成气泡的（还在传的、没传上的）；另外两种在等输入框拿回去 */
export const isShownQueued = (q: QueuedSend) => q.state === 'waiting' || q.state === 'failed'

/** 有本地预览、发之前能先看一遍的视频（安卓外壳那边的大文件没有本地地址，还是普通文件卡片），chat/DraftVideo.tsx 画 */
export const isVideoDraft = (d: Pick<AttachmentDraft, 'type' | 'previewUrl'>) => d.type.startsWith('video/') && !!d.previewUrl
/** 有本地预览、发之前能整屏放大看的照片，chat/DraftPhotoViewer.tsx 画 */
export const isPhotoDraft = (d: Pick<AttachmentDraft, 'type' | 'previewUrl'>) => d.type.startsWith('image/') && !!d.previewUrl

/** 小于这个的图片服务器不做压缩版（后端 ImageViews.MIN_BYTES），原图本来就一直留着 */
const COMPRESSED_FROM = 512 * 1024
/** 服务器会做压缩版、过几天只留压缩版的：视频，和不太小的 JPEG、PNG。才有「原图」可选 */
export const hasCompressedCopy = (d: Pick<AttachmentDraft, 'type' | 'size'>) =>
  d.type.startsWith('video/') || (/^image\/(jpeg|png)$/.test(d.type) && d.size >= COMPRESSED_FROM)

interface State {
  byConversation: Record<string, AttachmentDraft[]>
  /** 每个会话里点了发送、还在等上传的消息，按点发送的顺序 */
  queued: Record<string, QueuedSend[]>
  update: (conversationId: string, key: string, change: Partial<AttachmentDraft>) => void
  set: (conversationId: string, list: AttachmentDraft[]) => void
}

export const useAttachmentDrafts = create<State>()((set) => ({
  byConversation: {},
  queued: {},
  // 草稿在输入框里，或者已经点了发送、在等上传的消息里：两边都找。只换有这个草稿的那一份（上传进度一直在变，别的不跟着重画）
  update: (conversationId, key, change) =>
    set((s) => {
      const has = (list: AttachmentDraft[]) => list.some((d) => d.key === key)
      const patch = (d: AttachmentDraft) => (d.key === key ? { ...d, ...change } : d)
      const mine = s.byConversation[conversationId] ?? []
      const held = s.queued[conversationId] ?? []
      return {
        ...(has(mine) ? { byConversation: { ...s.byConversation, [conversationId]: mine.map(patch) } } : {}),
        ...(held.some((q) => has(q.drafts)) ? {
          queued: { ...s.queued, [conversationId]: held.map((q) => (has(q.drafts) ? { ...q, drafts: q.drafts.map(patch) } : q)) },
        } : {}),
      }
    }),
  set: (conversationId, list) => set((s) => ({ byConversation: { ...s.byConversation, [conversationId]: list } })),
}))

/** 草稿的文件：网页里的 File，或者还在安卓外壳那边、由外壳自己上传的大文件（ShellFile） */
const files = new Map<string, File | ShellFile>()
const uploads = new Map<string, AbortController>()

/**
 * 同时最多传几个，所有会话加起来算。一起传的越多，每个分到的网速越少：正式环境要求 60 秒内传完一块，
 * 二十个大文件一起传，每一块都超时，谁也传不完，连消息都收不到。小文件另留一个位置，不用等大文件
 */
export const UPLOADS_AT_ONCE = 3
export const BIG_AT_ONCE = 2
interface UploadJob {
  conversationId: string
  key: string
  file: File | ShellFile
  controller: AbortController
}
const isBig = (job: UploadJob) => job.file.size > SINGLE_REQUEST_MAX
/** 在排队的，先加的先传 */
let line: UploadJob[] = []
const running = new Set<UploadJob>()
/** 什么时候传好的：刷新后恢复时，太久以前传的服务器可能已经删了，要重传 */
const uploadedAt = new Map<string, number>()
/** 草稿的文件不要了（移除、发出去、删除） */
function forget(key: string) {
  files.delete(key)
  uploadedAt.delete(key)
}
/** 图片和视频要本地预览地址；安卓外壳那边的文件（ShellFile）网页里拿不到内容，没有 */
const localPreview = (file: File | ShellFile) =>
  file instanceof File && /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null
const drafts = (conversationId: string) => useAttachmentDrafts.getState().byConversation[conversationId] ?? []
const queuedIn = (conversationId: string) => useAttachmentDrafts.getState().queued[conversationId] ?? []
/** 输入框里的，或者已经点了发送、在等上传的消息里的 */
const findDraft = (conversationId: string, key: string) =>
  [...drafts(conversationId), ...queuedIn(conversationId).flatMap((q) => q.drafts)].find((d) => d.key === key)

/** 服务器 24 小时后删掉没发出去的上传；留点余量，超过 20 小时的恢复时重传 */
export const REUPLOAD_AFTER_MS = 20 * 60 * 60_000
/** 比这大的文件不存到本机（浏览器要把整个文件再复制一份进 IndexedDB）：刷新后要重新选 */
export const PERSIST_MAX_BYTES = 100 * 1024 * 1024

/** 当前登录的人：知道是谁以后才存到本机（restoreAttachmentDrafts 设） */
let owner: string | null = null
let restoring: Promise<void> | null = null
/** 刷新前在等上传的消息，从本机读出来了、还没放回内存（存的时候一起存，免得这时候点发送把它们冲掉） */
let unrestored: StoredQueuedSend[] = []

/** 把这个会话的草稿（连同文件）存到本机，在等上传的消息的附件也存（排在前面）。进度变化不存，只在加、删、换、传好时存 */
function persist(conversationId: string) {
  if (!owner) return
  const held = queuedIn(conversationId).flatMap((q) => q.drafts.map((d) => ({ d, queueId: q.id as string | undefined })))
  const list = [...held, ...drafts(conversationId).map((d) => ({ d, queueId: undefined }))]
    .map(({ d, queueId }, order): StoredDraft | null => {
      const file = files.get(d.key)
      // 外壳那边的文件、太大的文件不存到本机（存进浏览器要再复制一份）：刷新后就没了，和以前一样
      if (!(file instanceof File) || file.size > PERSIST_MAX_BYTES) return null
      return {
        key: d.key, owner: owner!, conversationId, order, name: d.name, type: d.type, file,
        attachment: d.status === 'done' ? d.attachment : undefined,
        uploadedAt: d.source || d.status === 'done' ? uploadedAt.get(d.key) : undefined,
        ...(d.videoEdit ? { videoEdit: d.videoEdit } : {}),
        ...(d.source ? { source: d.source } : {}),
        ...(d.original ? { original: true } : {}),
        ...(queueId ? { queueId } : {}),
      }
    })
    .filter((d): d is StoredDraft => d !== null)
  void saveConversation(owner, conversationId, list)
}

/** 在等上传的消息（字、回复、@）存到本机：刷新后放回输入框 */
function persistQueue() {
  if (!owner) return
  const items = Object.values(useAttachmentDrafts.getState().queued).flat()
    .map(({ id, conversationId, text, replyTo, picked, pickedAll, fileQuote, workCard }): StoredQueuedSend => ({
      id, conversationId, text, replyTo, picked, pickedAll, fileQuote, workCard,
    }))
  saveQueuedSends(owner, [...unrestored, ...items])
}

function setQueued(conversationId: string, list: QueuedSend[]) {
  useAttachmentDrafts.setState((s) => ({ queued: { ...s.queued, [conversationId]: list } }))
  persistQueue()
}

/**
 * 知道是谁登录了：把这个人存在本机的草稿放回各个会话（刷新前在输入框里的位置不变），
 * 还没传完、传失败或者传了太久的重新上传。刷新前点了发送、还在等上传的消息不自动发，连字一起放回输入框。
 * 同一个人只恢复一次
 */
export function restoreAttachmentDrafts(userId: string): Promise<void> {
  if (owner === userId && restoring) return restoring
  if (owner !== null && owner !== userId) dropAll()
  owner = userId
  // localStorage 现在就读：读出来以前要是点了发送，存的时候不会把它们冲掉
  const meta = loadQueuedSends(userId)
  unrestored = meta
  restoring = loadFor(userId).then((saved) => {
    if (owner !== userId) return
    unrestored = []
    const metaIds = new Set(meta.map((m) => m.id))
    const byConversation = new Map<string, StoredDraft[]>()
    for (const d of saved) byConversation.set(d.conversationId, [...(byConversation.get(d.conversationId) ?? []), d])
    for (const m of meta) if (!byConversation.has(m.conversationId)) byConversation.set(m.conversationId, [])
    const fresh = Date.now() - REUPLOAD_AFTER_MS
    for (const [conversationId, list] of byConversation) {
      const existing = new Set([...drafts(conversationId), ...queuedIn(conversationId).flatMap((q) => q.drafts)].map((d) => d.key))
      const restored = list
        .filter((d) => !existing.has(d.key))
        .sort((a, b) => a.order - b.order)
        .map((d): [AttachmentDraft, string | undefined] => {
          const file = d.file instanceof File ? d.file : new File([d.file], d.name, { type: d.type })
          files.set(d.key, file)
          const recent = (d.uploadedAt ?? 0) > fresh
          const ok = d.attachment !== undefined && recent
          if (ok || (recent && d.source)) uploadedAt.set(d.key, d.uploadedAt!)
          const draft: AttachmentDraft = {
            key: d.key,
            name: d.name,
            size: file.size,
            type: d.type,
            // 剪好的视频：看剪好的那个
            previewUrl: ok && d.videoEdit ? fileUrl(d.attachment!.id) : localPreview(file),
            status: ok ? 'done' : 'uploading',
            progress: ok ? 1 : 0,
            attachment: ok ? d.attachment : undefined,
            videoEdit: d.videoEdit,
            source: recent ? d.source : undefined,
            original: d.original,
          }
          return [draft, d.queueId !== undefined && metaIds.has(d.queueId) ? d.queueId : undefined]
        })
      const plain = restored.filter(([, queueId]) => queueId === undefined).map(([d]) => d)
      const back = meta
        .filter((m) => m.conversationId === conversationId)
        .map((m): QueuedSend => ({
          ...m, state: 'restored', createdAt: new Date().toISOString(), drafts: restored.filter(([, id]) => id === m.id).map(([d]) => d),
        }))
      if (plain.length === 0 && back.length === 0) continue
      useAttachmentDrafts.setState((s) => ({
        byConversation: { ...s.byConversation, [conversationId]: [...plain, ...(s.byConversation[conversationId] ?? [])] },
        queued: { ...s.queued, [conversationId]: [...back, ...(s.queued[conversationId] ?? [])] },
      }))
      // 原片传好了、只差剪：接着剪，不用重传
      for (const [d] of restored) {
        if (d.status !== 'uploading') continue
        if (d.source) settle(conversationId, d.key)
        else start(conversationId, d.key)
      }
    }
    persistQueue()
  })
  return restoring
}

/** 退出登录：内存里和本机存的附件草稿全清掉，在等上传的消息也不发了 */
export function forgetAttachmentDrafts(): Promise<void> {
  owner = null
  restoring = null
  unrestored = []
  dropAll()
  clearQueuedSends()
  return clearAll()
}

/** 只清内存里的（停掉上传、释放预览） */
function dropAll() {
  for (const controller of uploads.values()) controller.abort()
  uploads.clear()
  const { byConversation, queued } = useAttachmentDrafts.getState()
  for (const list of [...Object.values(byConversation), ...Object.values(queued).flat().map((q) => q.drafts)]) {
    for (const d of list) if (d.previewUrl) URL.revokeObjectURL(d.previewUrl)
  }
  files.clear()
  uploadedAt.clear()
  dropAllPreviews()
  useAttachmentDrafts.setState({ byConversation: {}, queued: {} })
}

/**
 * 加文件，默认加在最后；at 是插在第几个草稿前面（输入框里图片插在光标处时用）。
 * 返回没加进去的原因（太大、太多），全都加进去了返回 null
 */
export function addFiles(conversationId: string, picked: Iterable<File | ShellFile>, at?: number): 'too_large' | 'too_many' | null {
  let problem: 'too_large' | 'too_many' | null = null
  const list = [...drafts(conversationId)]
  let insertAt = at === undefined ? list.length : Math.max(0, Math.min(at, list.length))
  let gotImage = false
  for (const file of picked) {
    if (list.length >= MAX_FILES) {
      problem = 'too_many'
      break
    }
    if (file.size > MAX_FILE_BYTES) {
      problem = 'too_large'
      continue
    }
    const draft: AttachmentDraft = {
      key: uuid(),
      name: file.name || 'file',
      size: file.size,
      type: file.type,
      previewUrl: localPreview(file),
      status: 'uploading',
      progress: 0,
      // 已经勾了「原图」，后面再加的也是
      ...(list.some((d) => d.original) ? { original: true } : {}),
    }
    files.set(draft.key, file)
    list.splice(insertAt++, 0, draft)
    gotImage ||= file.type.startsWith('image/')
  }
  // 自己放了图进来（粘贴、「+」、拖进来、桌面版「发到聊天」）：多半就是刚截的那张，不再问「要发吗」
  if (gotImage) useShotSuggestion.getState().drop()
  useAttachmentDrafts.getState().set(conversationId, list)
  persist(conversationId)
  for (const d of list) if (d.status === 'uploading' && !uploads.has(d.key)) start(conversationId, d.key)
  return problem
}

/**
 * 开始传一个草稿。什么文件都照原样传：视频也传原片（下载拿到的就是它），服务器在后台转一份 1080p 的用来播放（后端 VideoPlays）。
 * 停掉（移除草稿、编辑换了文件、退出登录）用 controller
 */
function start(conversationId: string, key: string) {
  const file = files.get(key)
  if (!file) return
  const controller = new AbortController()
  uploads.set(key, controller)
  useAttachmentDrafts.getState().update(conversationId, key, {
    status: 'uploading', progress: 0, errorCode: undefined, source: undefined, attachment: undefined, processing: false, waiting: true,
  })
  line.push({ conversationId, key, file, controller })
  pump()
}

/** 有空位就从队里拿下一个开始传；大文件的位置满了，先传后面的小文件 */
function pump() {
  line = line.filter((job) => !job.controller.signal.aborted)
  while (running.size < UPLOADS_AT_ONCE) {
    const bigFull = [...running].filter(isBig).length >= BIG_AT_ONCE
    const next = line.find((job) => !bigFull || !isBig(job))
    if (!next) return
    line = line.filter((job) => job !== next)
    running.add(next)
    // 停掉的马上让出位置：网卡住时请求可能很久才结束。晚一步再看队，一次停掉一批时不会先把后面的开起来
    const leave = () => {
      if (running.delete(next)) queueMicrotask(pump)
    }
    next.controller.signal.addEventListener('abort', leave)
    useAttachmentDrafts.getState().update(next.conversationId, next.key, { waiting: false })
    void upload(next).finally(leave)
  }
}

function upload({ conversationId, key, file, controller }: UploadJob): Promise<void> {
  const { update } = useAttachmentDrafts.getState()
  const onProgress = (progress: number) => update(conversationId, key, { progress })
  const sending = isShellFile(file)
    ? uploadShellFile(conversationId, file, onProgress, controller.signal)
    : uploadFile(conversationId, file, onProgress, controller.signal)
  return sending
    .then((attachment) => {
      // 编辑过换了新文件：旧文件的上传结果不要了
      if (controller.signal.aborted) return
      uploadedAt.set(key, Date.now())
      update(conversationId, key, { source: attachment, progress: 1 })
      settle(conversationId, key)
    })
    .catch((e: unknown) => {
      if (controller.signal.aborted) return
      update(conversationId, key, { status: 'failed', errorCode: e instanceof ApiError ? e.code : 'unknown' })
      advance(conversationId)
    })
    .finally(() => {
      if (uploads.get(key) === controller) uploads.delete(key)
    })
}

/**
 * 原片传好了：没剪过就是它；剪过的让服务器剪（剪的时候还算「上传中」，发不出去），剪好的才是要发的。
 * 停掉（移除草稿、换了剪法）也用 uploads 里的 controller
 */
function settle(conversationId: string, key: string) {
  const d = findDraft(conversationId, key)
  if (!d?.source) return
  const { update } = useAttachmentDrafts.getState()
  if (!d.videoEdit) {
    update(conversationId, key, { status: 'done', progress: 1, attachment: d.source, processing: false })
    persist(conversationId)
    advance(conversationId)
    return
  }
  const controller = new AbortController()
  uploads.set(key, controller)
  update(conversationId, key, { status: 'uploading', progress: 1, processing: true, attachment: undefined, errorCode: undefined })
  persist(conversationId)
  editVideo(d.source.id, d.videoEdit, controller.signal)
    .then((edited) => {
      if (controller.signal.aborted) return
      const now = findDraft(conversationId, key)
      if (now?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(now.previewUrl)
      update(conversationId, key, { status: 'done', processing: false, attachment: edited, previewUrl: fileUrl(edited.id) })
      persist(conversationId)
      advance(conversationId)
    })
    .catch((e: unknown) => {
      if (controller.signal.aborted) return
      update(conversationId, key, { status: 'failed', processing: false, errorCode: e instanceof ApiError ? e.code : 'unknown' })
      advance(conversationId)
    })
    .finally(() => {
      if (uploads.get(key) === controller) uploads.delete(key)
    })
}

/** 重试：原片已经传好、是剪的时候出错就只重剪；原片也没了（服务器清掉了）或者是上传出错就从头传 */
export function retryUpload(conversationId: string, key: string) {
  const d = findDraft(conversationId, key)
  if (d?.source && d.videoEdit && d.errorCode !== 'file_not_found') settle(conversationId, key)
  else start(conversationId, key)
}

/**
 * 换一个剪法（null 是不剪了，发原片）：剪到一半的停掉，原片传好了就马上按新的剪，还在传就等传完。
 * 重新剪的时候先看本机的原片
 */
export function setVideoEdit(conversationId: string, key: string, edit: VideoEdit | null) {
  const d = findDraft(conversationId, key)
  const file = files.get(key)
  if (!d) return
  if (d.source) {
    uploads.get(key)?.abort()
    uploads.delete(key)
  }
  let previewUrl = d.previewUrl
  if (previewUrl && !previewUrl.startsWith('blob:') && file) previewUrl = localPreview(file)
  useAttachmentDrafts.getState().update(conversationId, key, { videoEdit: edit ?? undefined, previewUrl })
  if (d.source) settle(conversationId, key)
  else persist(conversationId)
}

/** 「原图」勾上、去掉：输入框里的一起变 */
export function setKeepOriginal(conversationId: string, original: boolean) {
  useAttachmentDrafts.getState().set(conversationId, drafts(conversationId).map((d) => ({ ...d, original })))
  persist(conversationId)
}

/** 草稿对应的本地文件（编辑图片时要用原文件）。已经发出去或移除了返回 undefined */
export function draftFile(key: string): File | undefined {
  const file = files.get(key)
  return file instanceof File ? file : undefined
}

/**
 * 换成编辑过的图片：位置不变，停掉原来的上传（或丢掉已经传好的），用新文件重新上传。
 * 新文件太大返回 'too_large'，原来的草稿不动
 */
export function replaceDraftFile(conversationId: string, key: string, file: File): 'too_large' | null {
  const old = drafts(conversationId).find((d) => d.key === key)
  if (!old) return null
  if (file.size > MAX_FILE_BYTES) return 'too_large'
  uploads.get(key)?.abort()
  uploads.delete(key)
  if (old.previewUrl) URL.revokeObjectURL(old.previewUrl)
  files.set(key, file)
  useAttachmentDrafts.getState().update(conversationId, key, {
    name: file.name || old.name,
    size: file.size,
    type: file.type,
    previewUrl: localPreview(file),
    attachment: undefined,
  })
  uploadedAt.delete(key)
  persist(conversationId)
  start(conversationId, key)
  return null
}

export function removeDraft(conversationId: string, key: string) {
  uploads.get(key)?.abort()
  uploads.delete(key)
  const list = drafts(conversationId)
  const gone = list.find((d) => d.key === key)
  if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl)
  forget(key)
  useAttachmentDrafts.getState().set(conversationId, list.filter((d) => d.key !== key))
  persist(conversationId)
}

/** 发出去了：本地文件不用再留。预览地址留给「发送中」的那条消息用，过一会儿再释放 */
function release(list: AttachmentDraft[]) {
  for (const d of list) {
    forget(d.key)
    if (d.previewUrl) {
      const url = d.previewUrl
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
  }
}

/** 发出去时附件的顺序：正文里记了图片位置时，这些图排在附件最前面，第 n 个位置对应第 n 张图 */
export function orderForBody(body: string, list: AttachmentDraft[], first?: (d: AttachmentDraft) => boolean): AttachmentDraft[] {
  const pick = first ?? (body.includes(IMAGE_MARK) ? (d: AttachmentDraft) => isInlineImage(d.type) : undefined)
  return pick ? [...list.filter(pick), ...list.filter((d) => !pick(d))] : list
}

function attachmentsFor(body: string, list: AttachmentDraft[], first?: (d: AttachmentDraft) => boolean): Attachment[] {
  return orderForBody(body, list, first).filter((d) => d.status === 'done' && d.attachment).map((d) => d.attachment!)
}

/**
 * 发送后清空。预览地址留给「发送中」的那条消息用，过一会儿再释放。
 * first 选中的排在前面（夹在字中间的图片排在所有附件最前，第 n 个占位符才对得上第 n 张图）
 */
export function takeDrafts(conversationId: string, first?: (d: AttachmentDraft) => boolean): Attachment[] {
  const list = drafts(conversationId)
  const done = attachmentsFor('', list, first)
  release(list)
  useAttachmentDrafts.getState().set(conversationId, [])
  persist(conversationId)
  return done
}

/**
 * 交给 sync 的 send 发出去：列表里出现「发送中」（是从「上传中」变过来的就用它的 clientMsgId，同一个气泡接着显示）。
 * 图片、视频的本地预览不马上释放，交给 localPreviews：消息里先拿它垫着，服务器的图下载完不闪
 */
function post(conversationId: string, message: OutgoingDraft, list: AttachmentDraft[], queued?: Pick<QueuedSend, 'id' | 'createdAt'>) {
  const body = bodyToSend(message.text)
  const ordered = orderForBody(body, list)
  const attachments = attachmentsFor(body, list)
  for (const d of list) forget(d.key)
  const previews = ordered.filter((d) => d.previewUrl && d.status === 'done' && d.attachment)
  for (const d of list) if (d.previewUrl && !previews.includes(d)) URL.revokeObjectURL(d.previewUrl)
  if (body === '' && attachments.length === 0) return
  const outgoing = {
    body,
    replyToId: message.replyTo?.id ?? null,
    mentionIds: message.picked.map(([userId]) => userId),
    mentionsAll: message.pickedAll !== null,
    attachments,
    ...(message.noLinkPreview ? { linkPreview: false } : {}),
    ...(message.fileQuote ? { fileQuote: message.fileQuote } : {}),
    ...(message.workCard ? { workCard: message.workCard } : {}),
    ...(list.some((d) => d.original) ? { keepOriginals: true } : {}),
  }
  const clientMsgId = queued
    ? (send(conversationId, outgoing, { clientMsgId: queued.id, createdAt: queued.createdAt }), queued.id)
    : send(conversationId, outgoing)
  holdPreviews(conversationId, clientMsgId, previews.map((d) => [d.attachment!.id, { key: d.key, url: d.previewUrl! }]))
}

/**
 * 点了发送：附件都传好了、前面也没有在等的消息，马上发；不然整条（字、回复、@、附件）先收起来，
 * 附件接着传，传完自动发出去（切到别的会话、别的页也照样发）。收起来的马上出现在消息列表最下面（「上传中」的气泡）。
 * 同一个会话里按点发送的顺序发：后点的（哪怕只有字）等前面的发出去再发。输入框由调用方清空。
 * keys：只发这几个附件（每张图各写各的说明时分成几条发），别的留着
 */
export function sendDrafts(conversationId: string, message: OutgoingDraft, keys?: string[]) {
  const all = drafts(conversationId)
  const list = keys ? all.filter((d) => keys.includes(d.key)) : all
  const rest = all.filter((d) => !list.includes(d))
  const ahead = queuedIn(conversationId).some((q) => q.state === 'waiting')
  if (!ahead && list.every((d) => d.status === 'done')) {
    useAttachmentDrafts.getState().set(conversationId, rest)
    persist(conversationId)
    post(conversationId, message, list)
  } else {
    const item: QueuedSend = { ...message, id: uuid(), conversationId, drafts: list, state: 'waiting', createdAt: new Date().toISOString() }
    useAttachmentDrafts.setState((s) => ({ byConversation: { ...s.byConversation, [conversationId]: rest } }))
    setQueued(conversationId, [...queuedIn(conversationId), item])
    persist(conversationId)
    advance(conversationId)
  }
  // 消息列表滚到底（新气泡在最下面）。只在点发送时滚：传完自动发出去的那一下，人可能正往上翻着看
  window.dispatchEvent(new CustomEvent('chat:sent', { detail: conversationId }))
}

/**
 * 上传有了结果：从前往后看在等的消息，附件都传好的发出去，有没传上的不发（气泡变成「没发出去」），
 * 碰到还在传的就停下（后面的等它，顺序不乱）
 */
function advance(conversationId: string) {
  const posted: QueuedSend[] = []
  const next: QueuedSend[] = []
  let changed = false
  let blocked = false
  for (const q of queuedIn(conversationId)) {
    if (q.state !== 'waiting') next.push(q)
    else if (q.drafts.some((d) => d.status === 'failed')) {
      next.push({ ...q, state: 'failed' })
      changed = true
    } else if (!blocked && q.drafts.every((d) => d.status === 'done')) {
      posted.push(q)
      changed = true
    } else {
      blocked = true
      next.push(q)
    }
  }
  if (!changed) return
  setQueued(conversationId, next)
  persist(conversationId)
  for (const q of posted) post(conversationId, q, q.drafts, q)
}

/**
 * 气泡上点了「取消」（还在传的）或「放回输入框」（没传上的）：这条不发了，从列表里拿掉，等输入框拿回去：
 * 字、回复、@ 放回输入框，文件也放回去（还在传的接着传，不用重新传；不要的在输入框里点 × 去掉，上传就停了）。
 * 后面在等它的消息，文件传好了的现在就发
 */
export function cancelQueued(conversationId: string, id: string) {
  const list = queuedIn(conversationId)
  if (!list.some((q) => q.id === id && isShownQueued(q))) return
  setQueued(conversationId, list.map((q) => (q.id === id ? { ...q, state: 'cancelled' } : q)))
  advance(conversationId)
}

/** 没传上的那条点了「重试」：没传上的文件重新传，传完照常发出去（排在后面点的、还在等的消息前面） */
export function retryQueued(conversationId: string, id: string) {
  const item = queuedIn(conversationId).find((q) => q.id === id)
  if (!item || item.state !== 'failed') return
  for (const d of item.drafts) if (d.status === 'failed') start(conversationId, d.key)
  setQueued(conversationId, queuedIn(conversationId).map((q) => (q.id === id ? { ...q, state: 'waiting' } : q)))
  advance(conversationId)
}

/** 没传上的那条点了「删除」：字和文件都不要了（是用户自己点的；想留着字用「放回输入框」） */
export function deleteQueued(conversationId: string, id: string) {
  const list = queuedIn(conversationId)
  const gone = list.find((q) => q.id === id)
  if (!gone) return
  for (const d of gone.drafts) {
    uploads.get(d.key)?.abort()
    uploads.delete(d.key)
    if (d.previewUrl) URL.revokeObjectURL(d.previewUrl)
    forget(d.key)
  }
  setQueued(conversationId, list.filter((q) => q.id !== id))
  persist(conversationId)
  advance(conversationId)
}

/**
 * 输入框拿回没发出去的（点了取消、放回输入框的，刷新前在等的）：附件放回输入框最前面（没传上的照样能重试），
 * 字、回复、@ 交给输入框放回去。还在等的、没传上的（列表里的气泡）不动
 */
export function takeBackQueued(conversationId: string): QueuedSend[] {
  const list = queuedIn(conversationId)
  const back = list.filter((q) => !isShownQueued(q))
  if (back.length === 0) return []
  useAttachmentDrafts.setState((s) => ({
    byConversation: { ...s.byConversation, [conversationId]: [...back.flatMap((q) => q.drafts), ...(s.byConversation[conversationId] ?? [])] },
  }))
  setQueued(conversationId, list.filter(isShownQueued))
  persist(conversationId)
  return back
}
