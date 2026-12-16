import type { Attachment } from '../api/types'
import { fileUrl, filesZipUrl } from '../api/files'

/** 能「下载」的附件：除了语音消息（播放条）都算，视频下载原片 */
export const downloadable = (a: Attachment) => !a.durationMs

/**
 * 把文件存到电脑上：服务器回的是 attachment，浏览器直接存进「下载」文件夹，页面不跳走。
 * 桌面版由外壳接住，也直接存进「下载」文件夹（desktop/src/downloads.ts）
 */
export function startDownload(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  a.rel = 'noopener'
  a.hidden = true
  document.body.append(a)
  a.click()
  a.remove()
}

/** 一个就直接下那个文件，几个就打成一个 zip */
export function downloadAttachments(ids: string[]) {
  if (ids.length === 0) return
  startDownload(ids.length === 1 ? fileUrl(ids[0], true) : filesZipUrl(ids))
}
