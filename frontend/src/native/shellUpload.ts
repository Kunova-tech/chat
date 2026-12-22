// 安卓 App（0.6.0 起）自己上传大文件：相册面板里选的、别的 App 分享进来的大文件不读进网页，
// 网页开始一个分片上传（POST /api/uploads），外壳一边从手机存储读一边一块块传（ShellUpload.java），
// 传完网页再拿 uploadId 发到会话。像 Teams 那样，2 GB 的视频也不占网页内存。
import { ApiError, del, ensureCsrf, post } from '../api/client'
import type { Attachment } from '../api/types'
import { finishUpload, stopIfAborted } from '../api/uploads'
import { native, type ListenerHandle, type ShellSource } from './bridge'
import { nativeInfo } from './nativeInfo'

/**
 * 还在外壳那边的一个文件（不在网页里）。shell 说是相册面板里的、分享进来的，还是外壳压好的视频（旧网页用过，现在视频都传原片），
 * id 只在外壳里有意义
 */
export interface ShellFile {
  shell: ShellSource
  id: string
  name: string
  size: number
  type: string
}

export const isShellFile = (file: unknown): file is ShellFile =>
  typeof file === 'object' && file !== null && 'shell' in file && typeof (file as ShellFile).id === 'string'

/** 外壳能不能自己上传（getInfo 的 nativeUpload） */
export async function shellCanUpload(): Promise<boolean> {
  if (!native?.uploadFile) return false
  return (await nativeInfo())?.nativeUpload === true
}

/**
 * 让外壳把文件传上去，返回 uploadId（交给「发到会话」的接口）。onProgress 是 0–1。
 * signal 停掉时外壳停下、后端那份删掉，抛 ApiError(0, 'aborted')
 */
export async function sendFromShell(file: ShellFile, onProgress: (fraction: number) => void,
  signal?: AbortSignal): Promise<string> {
  const shell = native
  const upload = shell?.uploadFile
  if (!shell || !upload) throw new ApiError(0, 'unknown')
  if (signal?.aborted) throw new ApiError(0, 'aborted')
  // 外壳用 WebView 的 Cookie 和防伪令牌：先确保有令牌
  await ensureCsrf()
  stopIfAborted(signal)
  const { id } = await post<{ id: string }>('/api/uploads', { fileName: file.name || 'file', size: file.size })
  let listener: ListenerHandle | undefined
  const stop = () => void shell.cancelUpload?.({ uploadId: id })?.catch(() => undefined)
  signal?.addEventListener('abort', stop)
  try {
    listener = await shell.addListener('upload', (event) => {
      if (event.uploadId === id) onProgress(Math.min(1, event.received / file.size))
    })
    try {
      await upload.call(shell, { source: file.shell, id: file.id, uploadId: id, size: file.size })
    } catch (e) {
      const code = (e as { code?: string })?.code
      throw new ApiError(0, signal?.aborted ? 'aborted' : code || 'network')
    }
    onProgress(1)
    stopIfAborted(signal)
    return id
  } catch (e) {
    void del(`/api/uploads/${id}`).catch(() => undefined)
    throw e
  } finally {
    signal?.removeEventListener('abort', stop)
    void listener?.remove()
  }
}

/** 外壳传完后变成这个会话里的附件（和 api/files.ts 的 uploadFile 一样，先不属于任何消息） */
export async function uploadShellFile(conversationId: string, file: ShellFile, onProgress: (fraction: number) => void,
  signal?: AbortSignal): Promise<Attachment> {
  const id = await sendFromShell(file, onProgress, signal)
  return finishUpload(id, () => post<Attachment>(`/api/conversations/${conversationId}/attachments?uploadId=${id}`))
}
