import { useEffect, useSyncExternalStore } from 'react'
import { formatSize } from '../api/files'
import { desktop, type DesktopDownload } from './bridge'

// 桌面版「下载」列表的状态（0.8.0 起的外壳才有）：外壳记着，这里只留一份给界面用。
// 浏览器不告诉网页下载了什么，所以网页版、手机上没有

export const hasDownloads = typeof desktop?.getDownloads === 'function'

const listeners = new Set<() => void>()
let list: DesktopDownload[] = []
/** 地址 → 最近一次下它的那条 */
let byUrl = new Map<string, DesktopDownload>()
/** 外壳给过列表了：刚打开页面时原来就有的不算新下的 */
let loaded = false
const popListeners = new Set<() => void>()

/** 有新开始下的、刚下完的：列表该自己跳出来了。返回取消监听的函数 */
export function onDownloadPop(listener: () => void): () => void {
  popListeners.add(listener)
  return () => {
    popListeners.delete(listener)
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const notify = () => listeners.forEach((l) => l())

const same = (a: DesktopDownload, b: DesktopDownload) =>
  a.received === b.received && a.state === b.state && a.size === b.size && a.missing === b.missing && a.name === b.name && a.at === b.at

/** 外壳给的新列表。没变的那几条用原来的对象：下载时一秒来几次，只有正在下的那张卡片要重画 */
export function putDownloads(next: DesktopDownload[]) {
  const old = new Map(list.map((d) => [d.id, d]))
  let pop = false
  list = next.map((d) => {
    const before = old.get(d.id)
    // 新开始下（重试也算），或者下完、没下完
    if (loaded && (d.state === 'active') !== (before?.state === 'active')) pop = true
    return before && same(before, d) ? before : d
  })
  byUrl = new Map()
  for (const d of list) if (d.url && !byUrl.has(d.url)) byUrl.set(d.url, d)
  loaded = true
  notify()
  if (pop) popListeners.forEach((l) => l())
}

/** 登录以后接上外壳，换人时换成那个人的 */
export function useDownloadsSync(ownerId: string | undefined) {
  useEffect(() => {
    if (!hasDownloads || !ownerId) return
    let gone = false
    // 先听再问：问的时候正好来了新的也不会漏
    const stop = desktop!.onDownloads?.((next) => putDownloads(next))
    void desktop!.getDownloads!(ownerId).then((next) => {
      if (!gone) putDownloads(next)
    })
    return () => {
      gone = true
      stop?.()
      putDownloads([])
      loaded = false
    }
  }, [ownerId])
}

export const useDownloads = () => useSyncExternalStore(subscribe, () => list)
/** 这个文件（下载地址）在这台电脑上下得怎么样了；没下过是 undefined */
export const useDownloadOf = (url: string | undefined) => useSyncExternalStore(subscribe, () => (url ? byUrl.get(url) : undefined))

/** 0–100；不知道一共多大是 null */
export const downloadPercent = (d: Pick<DesktopDownload, 'size' | 'received'>) =>
  d.size > 0 ? Math.min(100, Math.floor((d.received / d.size) * 100)) : null

/** 正在下的几个合起来的进度；没有在下的是 undefined，有不知道多大的是 null */
export function totalPercent(downloads: DesktopDownload[]): number | null | undefined {
  const active = downloads.filter((d) => d.state === 'active')
  if (active.length === 0) return undefined
  if (active.some((d) => d.size <= 0)) return null
  return downloadPercent({ size: active.reduce((n, d) => n + d.size, 0), received: active.reduce((n, d) => n + d.received, 0) })
}

/** 「76 MB / 182 MB」；不知道一共多大就只写下了多少 */
export const progressText = (d: DesktopDownload, lang: string) =>
  d.size > 0 ? `${formatSize(d.received, lang)} / ${formatSize(d.size, lang)}` : formatSize(d.received, lang)
