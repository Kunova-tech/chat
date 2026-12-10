import { create } from 'zustand'
import { ApiError } from '../api/client'
import { MAX_FILES, maxBytesFor, uploadFile } from '../api/files'
import type { Attachment } from '../api/types'
import { uuid } from '../lib/uuid'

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
  /** 图片在本地先显示一个预览（blob: 地址），不用等上传完 */
  previewUrl: string | null
  status: 'uploading' | 'done' | 'failed'
  progress: number
  attachment?: Attachment
  errorCode?: string
}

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

const files = new Map<string, File>()
const uploads = new Map<string, AbortController>()
const drafts = (conversationId: string) => useAttachmentDrafts.getState().byConversation[conversationId] ?? []

/**
 * 加文件，默认加在最后；at 是插在第几个草稿前面（输入框里图片插在光标处时用）。
 * 返回没加进去的原因（太大、太多），全都加进去了返回 null
 */
export function addFiles(conversationId: string, picked: Iterable<File>, at?: number): 'too_large' | 'too_many' | null {
  let problem: 'too_large' | 'too_many' | null = null
  const list = [...drafts(conversationId)]
  let insertAt = at === undefined ? list.length : Math.max(0, Math.min(at, list.length))
  for (const file of picked) {
    if (list.length >= MAX_FILES) {
      problem = 'too_many'
      break
    }
    if (file.size > maxBytesFor(file)) {
      problem = 'too_large'
      continue
    }
    const draft: AttachmentDraft = {
      key: uuid(),
      name: file.name || 'file',
      size: file.size,
      type: file.type,
      previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      status: 'uploading',
      progress: 0,
    }
    files.set(draft.key, file)
    list.splice(insertAt++, 0, draft)
  }
  useAttachmentDrafts.getState().set(conversationId, list)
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
  uploadFile(conversationId, file, (progress) => update(conversationId, key, { progress }), controller.signal)
    .then((attachment) => {
      // 编辑过换了新文件：旧文件的上传结果不要了
      if (controller.signal.aborted) return
      update(conversationId, key, { status: 'done', progress: 1, attachment })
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
  return files.get(key)
}

/**
 * 换成编辑过的图片：位置不变，停掉原来的上传（或丢掉已经传好的），用新文件重新上传。
 * 新文件太大返回 'too_large'，原来的草稿不动
 */
export function replaceDraftFile(conversationId: string, key: string, file: File): 'too_large' | null {
  const old = drafts(conversationId).find((d) => d.key === key)
  if (!old) return null
  if (file.size > maxBytesFor(file)) return 'too_large'
  uploads.get(key)?.abort()
  uploads.delete(key)
  if (old.previewUrl) URL.revokeObjectURL(old.previewUrl)
  files.set(key, file)
  useAttachmentDrafts.getState().update(conversationId, key, {
    name: file.name || old.name,
    size: file.size,
    type: file.type,
    previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
    attachment: undefined,
  })
  start(conversationId, key)
  return null
}

export function removeDraft(conversationId: string, key: string) {
  uploads.get(key)?.abort()
  const list = drafts(conversationId)
  const gone = list.find((d) => d.key === key)
  if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl)
  files.delete(key)
  useAttachmentDrafts.getState().set(conversationId, list.filter((d) => d.key !== key))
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
    if (d.previewUrl) {
      const url = d.previewUrl
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
  }
  useAttachmentDrafts.getState().set(conversationId, [])
  return done
}
