import { create } from 'zustand'
import { ApiError } from '../api/client'
import { MAX_FILE_BYTES, MAX_FILES, uploadFile } from '../api/files'
import type { Attachment } from '../api/types'
import { uuid } from '../lib/uuid'
import { isShellFile, type ShellFile, uploadShellFile } from '../native/shellUpload'
import { clearAll, loadFor, saveConversation, type StoredDraft } from './attachmentDraftStore'

/**
 * 输入框里还没发出去的附件。选好文件马上开始上传，发送时只带上传好的 id。
 * 放在全局：切到别的会话再回来，上传不中断，草稿也还在。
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
  progress: number
  attachment?: Attachment
  errorCode?: string
}

/** 有本地预览、发之前能先看一遍的视频（安卓外壳那边的大文件没有本地地址，还是普通文件卡片），chat/DraftVideo.tsx 画 */
export const isVideoDraft = (d: Pick<AttachmentDraft, 'type' | 'previewUrl'>) => d.type.startsWith('video/') && !!d.previewUrl
/** 有本地预览、发之前能整屏放大看的照片，chat/DraftPhotoViewer.tsx 画 */
export const isPhotoDraft = (d: Pick<AttachmentDraft, 'type' | 'previewUrl'>) => d.type.startsWith('image/') && !!d.previewUrl

interface State {
  byConversation: Record<string, AttachmentDraft[]>
  update: (conversationId: string, key: string, change: Partial<AttachmentDraft>) => void
  set: (conversationId: string, list: AttachmentDraft[]) => void
}

export const useAttachmentDrafts = create<State>()((set) => ({
  byConversation: {},
  update: (conversationId, key, change) =>
    set((s) => ({
      byConversation: {
        ...s.byConversation,
        [conversationId]: (s.byConversation[conversationId] ?? []).map((d) => (d.key === key ? { ...d, ...change } : d)),
      },
    })),
  set: (conversationId, list) => set((s) => ({ byConversation: { ...s.byConversation, [conversationId]: list } })),
}))

/** 草稿的文件：网页里的 File，或者还在安卓外壳那边、由外壳自己上传的大文件（ShellFile） */
const files = new Map<string, File | ShellFile>()
const uploads = new Map<string, AbortController>()
/** 什么时候传好的：刷新后恢复时，太久以前传的服务器可能已经删了，要重传 */
const uploadedAt = new Map<string, number>()
/** 图片和视频要本地预览地址；安卓外壳那边的文件（ShellFile）网页里拿不到内容，没有 */
const localPreview = (file: File | ShellFile) =>
  file instanceof File && /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null
const drafts = (conversationId: string) => useAttachmentDrafts.getState().byConversation[conversationId] ?? []

/** 服务器 24 小时后删掉没发出去的上传；留点余量，超过 20 小时的恢复时重传 */
export const REUPLOAD_AFTER_MS = 20 * 60 * 60_000
/** 比这大的文件不存到本机（浏览器要把整个文件再复制一份进 IndexedDB）：刷新后要重新选 */
export const PERSIST_MAX_BYTES = 100 * 1024 * 1024

/** 当前登录的人：知道是谁以后才存到本机（restoreAttachmentDrafts 设） */
let owner: string | null = null
let restoring: Promise<void> | null = null

/** 把这个会话的草稿（连同文件）存到本机。进度变化不存，只在加、删、换、传好时存 */
function persist(conversationId: string) {
  if (!owner) return
  const list = drafts(conversationId)
    .map((d, order): StoredDraft | null => {
      const file = files.get(d.key)
      // 外壳那边的文件、太大的文件不存到本机（存进浏览器要再复制一份）：刷新后就没了，和以前一样
      if (!(file instanceof File) || file.size > PERSIST_MAX_BYTES) return null
      return {
        key: d.key, owner: owner!, conversationId, order, name: d.name, type: d.type, file,
        attachment: d.status === 'done' ? d.attachment : undefined,
        uploadedAt: d.status === 'done' ? uploadedAt.get(d.key) : undefined,
      }
    })
    .filter((d): d is StoredDraft => d !== null)
  void saveConversation(owner, conversationId, list)
}

/**
 * 知道是谁登录了：把这个人存在本机的草稿放回各个会话（刷新前在输入框里的位置不变），
 * 还没传完、传失败或者传了太久的重新上传。同一个人只恢复一次
 */
export function restoreAttachmentDrafts(userId: string): Promise<void> {
  if (owner === userId && restoring) return restoring
  if (owner !== null && owner !== userId) dropAll()
  owner = userId
  restoring = loadFor(userId).then((saved) => {
    if (owner !== userId) return
    const byConversation = new Map<string, StoredDraft[]>()
    for (const d of saved) byConversation.set(d.conversationId, [...(byConversation.get(d.conversationId) ?? []), d])
    const fresh = Date.now() - REUPLOAD_AFTER_MS
    for (const [conversationId, list] of byConversation) {
      const existing = new Set(drafts(conversationId).map((d) => d.key))
      const restored = list
        .filter((d) => !existing.has(d.key))
        .sort((a, b) => a.order - b.order)
        .map((d): AttachmentDraft => {
          const file = d.file instanceof File ? d.file : new File([d.file], d.name, { type: d.type })
          files.set(d.key, file)
          const ok = d.attachment !== undefined && (d.uploadedAt ?? 0) > fresh
          if (ok) uploadedAt.set(d.key, d.uploadedAt!)
          return {
            key: d.key,
            name: d.name,
            size: file.size,
            type: d.type,
            previewUrl: localPreview(file),
            status: ok ? 'done' : 'uploading',
            progress: ok ? 1 : 0,
            attachment: ok ? d.attachment : undefined,
          }
        })
      if (restored.length === 0) continue
      useAttachmentDrafts.getState().set(conversationId, [...restored, ...drafts(conversationId)])
      for (const d of restored) if (d.status === 'uploading') start(conversationId, d.key)
    }
  })
  return restoring
}

/** 退出登录：内存里和本机存的附件草稿全清掉 */
export function forgetAttachmentDrafts(): Promise<void> {
  owner = null
  restoring = null
  dropAll()
  return clearAll()
}

/** 只清内存里的（停掉上传、释放预览） */
function dropAll() {
  for (const controller of uploads.values()) controller.abort()
  uploads.clear()
  for (const list of Object.values(useAttachmentDrafts.getState().byConversation)) {
    for (const d of list) if (d.previewUrl) URL.revokeObjectURL(d.previewUrl)
  }
  files.clear()
  uploadedAt.clear()
  useAttachmentDrafts.setState({ byConversation: {} })
}

/**
 * 加文件，默认加在最后；at 是插在第几个草稿前面（输入框里图片插在光标处时用）。
 * 返回没加进去的原因（太大、太多），全都加进去了返回 null
 */
export function addFiles(conversationId: string, picked: Iterable<File | ShellFile>, at?: number): 'too_large' | 'too_many' | null {
  let problem: 'too_large' | 'too_many' | null = null
  const list = [...drafts(conversationId)]
  let insertAt = at === undefined ? list.length : Math.max(0, Math.min(at, list.length))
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
    }
    files.set(draft.key, file)
    list.splice(insertAt++, 0, draft)
  }
  useAttachmentDrafts.getState().set(conversationId, list)
  persist(conversationId)
  for (const d of list) if (d.status === 'uploading' && !uploads.has(d.key)) start(conversationId, d.key)
  return problem
}

function start(conversationId: string, key: string) {
  const file = files.get(key)
  if (!file) return
  const controller = new AbortController()
  uploads.set(key, controller)
  const { update } = useAttachmentDrafts.getState()
  update(conversationId, key, { status: 'uploading', progress: 0, errorCode: undefined })
  const onProgress = (progress: number) => update(conversationId, key, { progress })
  const sending = isShellFile(file)
    ? uploadShellFile(conversationId, file, onProgress, controller.signal)
    : uploadFile(conversationId, file, onProgress, controller.signal)
  sending
    .then((attachment) => {
      // 编辑过换了新文件：旧文件的上传结果不要了
      if (controller.signal.aborted) return
      uploadedAt.set(key, Date.now())
      update(conversationId, key, { status: 'done', progress: 1, attachment })
      persist(conversationId)
    })
    .catch((e: unknown) => {
      if (controller.signal.aborted) return
      update(conversationId, key, { status: 'failed', errorCode: e instanceof ApiError ? e.code : 'unknown' })
    })
    .finally(() => {
      if (uploads.get(key) === controller) uploads.delete(key)
    })
}

export function retryUpload(conversationId: string, key: string) {
  start(conversationId, key)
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
  const list = drafts(conversationId)
  const gone = list.find((d) => d.key === key)
  if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl)
  files.delete(key)
  uploadedAt.delete(key)
  useAttachmentDrafts.getState().set(conversationId, list.filter((d) => d.key !== key))
  persist(conversationId)
}

/**
 * 发送后清空。预览地址留给「发送中」的那条消息用，过一会儿再释放。
 * first 选中的排在前面（夹在字中间的图片排在所有附件最前，第 n 个占位符才对得上第 n 张图）
 */
export function takeDrafts(conversationId: string, first?: (d: AttachmentDraft) => boolean): Attachment[] {
  const list = drafts(conversationId)
  const ordered = first ? [...list.filter(first), ...list.filter((d) => !first(d))] : list
  const done = ordered.filter((d) => d.status === 'done' && d.attachment).map((d) => d.attachment!)
  for (const d of list) {
    files.delete(d.key)
    uploadedAt.delete(d.key)
    if (d.previewUrl) {
      const url = d.previewUrl
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
  }
  useAttachmentDrafts.getState().set(conversationId, [])
  persist(conversationId)
  return done
}
