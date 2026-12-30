// 文件开在自己的标签页（桌面版是自己的窗口，0.11.0 起），原来的 Chat 照样能回消息、再开别的文件来核对（ADR-0043）。
// 页面是 files/OpenedFilePage.tsx。都用 noopener：每个标签页各用各的进程，一个文件算得慢不会拖慢聊天
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { driveKey, type DriveItem } from '../api/drive'
import { openedAs, type OpenedFile } from '../chat/openFile'
import { MOBILE, mediaMatches } from '../chat/useMediaQuery'
import { desktop, isDesktopApp } from '../desktop/bridge'
import { mainlyMouse } from '../lib/pointer'
import { isNativeApp } from '../native/bridge'
import type { PreviewPanel } from './drive/DrivePreview'

/** 用鼠标的电脑才这样开；手机、平板、安卓 App 还是整屏打开。旧的桌面版会把新标签页交给浏览器（那里不一定登录了），也照旧 */
export const canOpenApart = () => !isNativeApp && (!isDesktopApp || desktop?.fileWindows === true) && mainlyMouse() && !mediaMatches(MOBILE)

/** 网盘里点一下就单独打开的：表格、文档、演示、PDF。图片、视频还是在这一页看，能左右翻 */
export const opensApart = (item: Pick<DriveItem, 'name' | 'mimeType'>) =>
  openedAs({ fileName: item.name, mimeType: /\.pdf$/i.test(item.name) ? 'application/pdf' : (item.mimeType ?? '') }) !== null && canOpenApart()

const withQuery = (path: string, query: Record<string, string | number | null | undefined>) => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value != null) params.set(key, String(value))
  return params.size > 0 ? `${path}?${params}` : path
}

export const driveFilePath = (id: string, panel: PreviewPanel = null) => withQuery(`/open/file/${id}`, { panel })

/** 聊天里的文件：按消息的号去问是谁、什么时候发的 */
export const chatFilePath = (conversationId: string, { file, source, place }: Pick<OpenedFile, 'file' | 'source' | 'place'>) =>
  withQuery(`/open/chat/${conversationId}/${source.seq}/${file.id}`, { ...place })

export const openApart = (path: string) => void window.open(path, '_blank', 'noopener')

/** 关掉自己这个标签页、窗口。浏览器不让关的（自己输地址进来的）去「文件」 */
export function closeApart(leave: () => void) {
  window.close()
  window.setTimeout(leave, 300)
}

const CHANNEL = 'chat-files'
/** 都关掉以后约 10 秒才有新的一版，网慢再晚一点 */
const LATER = [0, 12_000, 30_000]

/** 单独打开的文件关掉了：告诉别的标签页，列表里的大小、时间、第几版要更新 */
export function useTellClosed() {
  useEffect(() => {
    const tell = () => {
      if (typeof BroadcastChannel === 'undefined') return
      const channel = new BroadcastChannel(CHANNEL)
      channel.postMessage('closed')
      channel.close()
    }
    window.addEventListener('pagehide', tell)
    return () => window.removeEventListener('pagehide', tell)
  }, [])
}

export function useRefreshWhenClosed() {
  const client = useQueryClient()
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(CHANNEL)
    const timers = new Set<number>()
    channel.onmessage = () => {
      for (const ms of LATER) timers.add(window.setTimeout(() => void client.invalidateQueries({ queryKey: driveKey }), ms))
    }
    return () => {
      channel.close()
      timers.forEach((timer) => window.clearTimeout(timer))
    }
  }, [client])
}
