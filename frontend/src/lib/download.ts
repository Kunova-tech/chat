import type { Attachment } from '../api/types'
import { fileUrl, filesZipUrl } from '../api/files'
import { isNativeApp } from '../native/bridge'
import { knownNativeInfo } from '../native/nativeInfo'

/** 能「下载」的附件：除了语音消息（播放条）都算，视频下载原片 */
export const downloadable = (a: Attachment) => !a.durationMs

/** 安卓 App 0.13.7 起外壳会存文件（WebDownloads），更早的点了什么都不发生 */
const SAVES_FILES = 1307

/** 这里点「下载」存不存得下来；存不下来的就不给这一项 */
export const canDownload = () => !isNativeApp || (knownNativeInfo()?.versionCode ?? 0) >= SAVES_FILES

/**
 * 把文件存到电脑上：服务器回的是 attachment，浏览器直接存进「下载」文件夹，页面不跳走。
 * 桌面版由外壳接住，也直接存进「下载」文件夹（desktop/src/downloads.ts）；安卓 App 里图片、视频存进相册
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
