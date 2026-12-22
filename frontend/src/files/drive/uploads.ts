// 往网盘传文件的队列：一次传两个，右下角的面板显示进度。离开「文件」页也接着传（放在模块里，不跟着页面卸载）
import { useSyncExternalStore } from 'react'
import { ApiError } from '../../api/client'
import { DRIVE_MAX_FILE_BYTES, type DriveItem, uploadToDrive } from '../../api/drive'
import { uuid } from '../../lib/uuid'

export type UploadState = 'queued' | 'uploading' | 'done' | 'failed'

export interface Upload {
  id: string
  name: string
  size: number
  state: UploadState
  progress: number
  /** 失败的原因（错误码，界面翻译） */
  error?: string
  /** 开始传的时间，用来估还剩多久 */
  startedAt?: number
  file: File
  parentId: string | null
  path: string | null
  /** 传到频道文件库的最上层（parentId 为空时） */
  channelId?: string | null
  /** 传成这个文件的新版本（ADR-0029），note 是这次改了什么 */
  versionOf?: { id: string; note?: string | null } | null
}

/** 传的时候这里已经有同名的文件：等用户选「传成新版本」还是「另存一份」 */
export interface Conflict {
  id: string
  file: File
  existing: DriveItem
  parentId: string | null
  channelId: string | null
}

const PARALLEL = 2
let uploads: Upload[] = []
const listeners = new Set<() => void>()
let onFinished: (() => void) | null = null
let conflicts: Conflict[] = []
const conflictListeners = new Set<() => void>()

const emitConflicts = () => {
  conflicts = [...conflicts]
  conflictListeners.forEach((l) => l())
}

const emit = () => {
  uploads = [...uploads]
  listeners.forEach((l) => l())
}

const update = (id: string, change: Partial<Upload>) => {
  uploads = uploads.map((u) => (u.id === id ? { ...u, ...change } : u))
  emit()
}

function pump() {
  while (uploads.filter((u) => u.state === 'uploading').length < PARALLEL) {
    const next = uploads.find((u) => u.state === 'queued')
    if (!next) return
    update(next.id, { state: 'uploading', startedAt: Date.now() })
    uploadToDrive(next.file, next.parentId, next.path, (progress) => update(next.id, { progress }), undefined, next.channelId, next.versionOf)
      .then(() => {
        update(next.id, { state: 'done', progress: 1 })
        onFinished?.()
      })
      .catch((e: unknown) => update(next.id, { state: 'failed', error: e instanceof ApiError ? e.code : 'unknown' }))
      .finally(pump)
  }
}

/** 一个要传的文件：path 是上传整个文件夹时的相对路径（含文件名） */
export interface PickedFile {
  file: File
  path: string | null
}

/**
 * 排进队列；太大的直接标成失败，不白传。refresh：每传完一个刷新列表和空间。channelId：传到这个频道文件库的最上层。
 * existing：那个文件夹里现在有的东西。单个文件（不是整个文件夹）和里面的文件同名的先不传，问用户（ADR-0029）
 */
export function enqueueUploads(
  files: PickedFile[],
  parentId: string | null,
  refresh: () => void,
  channelId?: string | null,
  existing?: DriveItem[] | null,
) {
  onFinished = refresh
  const target = parentId ? null : (channelId ?? null)
  for (const { file, path } of files) {
    const same = !path && file.size <= DRIVE_MAX_FILE_BYTES
      ? existing?.find((i) => !i.folder && i.name.toLowerCase() === file.name.toLowerCase())
      : undefined
    if (same) {
      conflicts.push({ id: uuid(), file, existing: same, parentId, channelId: target })
      continue
    }
    queue(file, parentId, path, target, null)
  }
  emit()
  emitConflicts()
  pump()
}

function queue(file: File, parentId: string | null, path: string | null, channelId: string | null, versionOf: Upload['versionOf']) {
  const tooBig = file.size > DRIVE_MAX_FILE_BYTES
  uploads.push({
    id: uuid(),
    name: file.name,
    size: file.size,
    state: tooBig ? 'failed' : 'queued',
    error: tooBig ? 'file_too_large' : undefined,
    progress: 0,
    file,
    parentId,
    path,
    channelId,
    versionOf,
  })
}

/** 同名的文件选好了：version 传成新版本（note 可以不写），copy 另存一份（服务器自动改成「名字 (1)」） */
export function resolveConflict(id: string, choice: 'version' | 'copy', note?: string) {
  const c = conflicts.find((x) => x.id === id)
  if (!c) return
  conflicts = conflicts.filter((x) => x.id !== id)
  queue(c.file, c.parentId, null, c.channelId, choice === 'version' ? { id: c.existing.id, note: note?.trim() || null } : null)
  emit()
  emitConflicts()
  pump()
}

/** 还有文件在传、在排队、在等用户选同名怎么办 */
export const hasActiveUploads = () => conflicts.length > 0 || uploads.some((u) => u.state === 'queued' || u.state === 'uploading')

/** 不传了 */
export function dropConflict(id: string) {
  conflicts = conflicts.filter((x) => x.id !== id)
  emitConflicts()
}

const subscribeConflicts = (listener: () => void) => {
  conflictListeners.add(listener)
  return () => conflictListeners.delete(listener)
}

export const useConflicts = () => useSyncExternalStore(subscribeConflicts, () => conflicts)

/** 关掉面板：传完的、失败的清掉，正在传的留着 */
export function clearFinishedUploads() {
  uploads = uploads.filter((u) => u.state === 'queued' || u.state === 'uploading')
  emit()
}

export function retryUpload(id: string) {
  update(id, { state: 'queued', progress: 0, error: undefined })
  pump()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useUploads = () => useSyncExternalStore(subscribe, () => uploads)

/** 测试用：清空队列 */
export function resetUploads() {
  uploads = []
  conflicts = []
  emit()
  emitConflicts()
}

/** <input type="file" webkitdirectory> 选的文件带 webkitRelativePath（「设计稿/图标/a.png」） */
export const fromInput = (list: FileList | null): PickedFile[] =>
  Array.from(list ?? []).map((file) => ({ file, path: file.webkitRelativePath || null }))

/** 拖进来的东西：文件夹要一层层读出里面的文件（浏览器的 FileSystemEntry），文件直接用 */
export async function fromDrop(data: DataTransfer): Promise<PickedFile[]> {
  const entries = Array.from(data.items ?? [])
    .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
    .filter((e): e is FileSystemEntry => !!e)
  if (entries.length === 0) return Array.from(data.files).map((file) => ({ file, path: null }))
  const result: PickedFile[] = []
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      result.push({ file, path: prefix ? `${prefix}/${file.name}` : null })
      return
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const folder = prefix ? `${prefix}/${entry.name}` : entry.name
    // readEntries 一次最多给 100 个，读到空为止
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (batch.length === 0) break
      for (const child of batch) await walk(child, folder)
    }
  }
  for (const entry of entries) await walk(entry, '')
  return result
}
