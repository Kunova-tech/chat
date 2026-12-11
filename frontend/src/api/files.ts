// 上传和打开附件。上传用 XMLHttpRequest：fetch 拿不到上传进度
import { ApiError, csrfToken, ensureCsrf } from './client'
import type { Attachment } from './types'

/** 和后端一样：单个文件最大 25 MB，视频放宽到 100 MB（手机录的原视频）；一条消息最多 10 个 */
export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024
export const MAX_FILES = 10

/**
 * 后端认得出文件头的视频（AttachmentService.sniffVideo）：mp4、mov、3gp（都是 ftyp 开头），webm、mkv（都是 EBML 开头）。
 * 只有这些放宽到 100 MB；avi、wmv 这类后端当普通文件，还是 25 MB，免得传完了才说太大
 */
export const BIG_VIDEO_TYPES = new Set([
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/3gpp', 'video/3gpp2', 'video/x-m4v',
])

/** 这个文件最大能传多大：上面那几种视频 100 MB，别的 25 MB */
export const maxBytesFor = (file: { type: string }) =>
  BIG_VIDEO_TYPES.has(file.type.split(';')[0].trim().toLowerCase()) ? MAX_VIDEO_BYTES : MAX_FILE_BYTES

export const fileUrl = (id: string, download = false) => `/api/files/${id}${download ? '?download=true' : ''}`
export const thumbnailUrl = (id: string) => `/api/files/${id}/thumbnail`

/** 语音消息上传时多带的：时长（毫秒）和波形（每格一个 0–9 的数字） */
export interface VoiceMeta {
  durationMs: number
  waveform: string
}

/** 传到某个会话，先不属于任何消息；发消息时带上返回的 id。onProgress 是 0–1。带 voice 就是语音消息 */
export async function uploadFile(
  conversationId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
  voice?: VoiceMeta,
): Promise<Attachment> {
  await ensureCsrf()
  const query = voice ? `?durationMs=${Math.round(voice.durationMs)}&waveform=${voice.waveform}` : ''
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/conversations/${conversationId}/attachments${query}`)
    xhr.withCredentials = true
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
