// 上传和打开附件。上传用 XMLHttpRequest：fetch 拿不到上传进度
import { ApiError, api, csrfToken, ensureCsrf, post } from './client'
import type { Attachment } from './types'
import { finishUpload, sendInParts, SINGLE_REQUEST_MAX, SINGLE_TIMEOUT_MS, stopIfAborted } from './uploads'

/** 和后端一样：单个文件最大 2 GB，什么类型都一样（大文件分片传，见 uploads.ts）；一条消息最多 10 个 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024
/** 不超过这么大的图片后端才做缩略图、在聊天里当图片显示（截图编辑后压到这以下） */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024
/**
 * 安卓 App 相册面板里选的最大多大：那边是经过桥一段段读进网页内存的，太大手机会撑不住。
 * 更大的文件用曲别针选（系统的文件选择器，不经过内存）
 */
export const MAX_GALLERY_BYTES = 100 * 1024 * 1024
export const MAX_FILES = 10

/** version：在聊天里编辑过的文件（ADR-0039）要第几版，不写是最新的 */
export const fileUrl = (id: string, download = false, version?: number) => {
  const query = [download && 'download=true', version && `version=${version}`].filter(Boolean).join('&')
  return `/api/files/${id}${query && `?${query}`}`
}
/** 消息上的附件：改过的带上第几版，浏览器不会拿以前存着的旧文件 */
export const attachmentUrl = (a: Pick<Attachment, 'id' | 'version'>) => fileUrl(a.id, true, (a.version ?? 1) > 1 ? a.version : undefined)
/** 几个附件打成一个 zip 下载（消息右键「全部下载」、多选后下载），视频是原片 */
export const filesZipUrl = (ids: string[]) => `/api/files/zip?${ids.map((id) => `ids=${id}`).join('&')}`
export const thumbnailUrl = (id: string) => `/api/files/${id}/thumbnail`
/** 在页面里播放的视频：服务器转好了是 1080p 的播放版，没转好、不用转的是原片（下载还是 fileUrl，原片） */
export const playUrl = (id: string) => `/api/files/${id}/play`

/**
 * 发之前剪视频（chat/VideoEditor.tsx）：从 startMs 剪到 endMs；crop 是要留的那块（按浏览器里看到的画面的像素，null 是整个画面）；
 * 裁完再顺时针转 turn 个 90°，最后左右翻（flip）
 */
export interface VideoEdit {
  startMs: number
  endMs: number
  crop: { x: number; y: number; w: number; h: number } | null
  turn: 0 | 1 | 2 | 3
  flip: boolean
}

/** 让服务器剪一个还没发出去的视频，返回剪好的新附件（也还没发出去）。要等剪完（几秒到几分钟） */
export const editVideo = (attachmentId: string, edit: VideoEdit, signal?: AbortSignal) =>
  api<Attachment>(`/api/files/${attachmentId}/edit`, { method: 'POST', body: JSON.stringify(edit), signal })

/** 语音消息上传时多带的：时长（毫秒）和波形（每格一个 0–9 的数字） */
export interface VoiceMeta {
  durationMs: number
  waveform: string
}

/**
 * 传到某个会话，先不属于任何消息；发消息时带上返回的 id。onProgress 是 0–1。带 voice 就是语音消息，
 * 带 roundMs（录的那端量好的时长）就是圆形视频消息
 */
export async function uploadFile(
  conversationId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  voice?: VoiceMeta,
  roundMs?: number,
): Promise<Attachment> {
  if (!voice && roundMs === undefined && file.size > SINGLE_REQUEST_MAX) {
    const id = await sendInParts(file, onProgress, signal)
    return finishUpload(id, () => post<Attachment>(`/api/conversations/${conversationId}/attachments?uploadId=${id}`))
  }
  await ensureCsrf()
  stopIfAborted(signal)
  const query = voice ? `?durationMs=${Math.round(voice.durationMs)}&waveform=${voice.waveform}`
    : roundMs !== undefined ? `?roundMs=${Math.max(1, Math.round(roundMs))}` : ''
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/conversations/${conversationId}/attachments${query}`)
    xhr.withCredentials = true
    xhr.timeout = SINGLE_TIMEOUT_MS
    const token = csrfToken()
    if (token) xhr.setRequestHeader('X-XSRF-TOKEN', token)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let body: { code?: string } = {}
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // 代理返回的 HTML 错误页之类
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as Attachment)
      else reject(new ApiError(xhr.status, body.code ?? (xhr.status === 413 ? 'file_too_large' : 'unknown')))
    }
    xhr.onerror = () => reject(new ApiError(0, 'network'))
    xhr.ontimeout = () => reject(new ApiError(0, 'network'))
    xhr.onabort = () => reject(new ApiError(0, 'aborted'))
    signal?.addEventListener('abort', () => xhr.abort())
    const form = new FormData()
    form.append('file', file, file.name)
    xhr.send(form)
  })
}

/** 1.2 MB 这种写法 */
export function formatSize(bytes: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  return `${value.toLocaleString(lang, { maximumFractionDigits: digits })} ${units[unit]}`
}
