import { useEffect, useState } from 'react'
import { native } from './bridge'

// 网页版上的「下载安卓 App」：安装包放在服务器的 /android/ 下（docs/runbook.md「发布安卓新版本」），
// 读 App 自己检查更新用的 latest.json 就知道最新安装包的地址，不用每次发版改前端。

export interface AndroidDownload {
  url: string
  version: string
}

/** 只认自己网站上的安装包地址；清单格式不对返回 null */
function parseManifest(data: unknown): AndroidDownload | null {
  if (typeof data !== 'object' || data === null) return null
  const { url, version } = data as { url?: unknown; version?: unknown }
  if (typeof url !== 'string' || typeof version !== 'string' || !/^[0-9A-Za-z.+-]{1,40}$/.test(version)) return null
  try {
    const full = new URL(url, window.location.origin)
    if (full.origin !== window.location.origin || !full.pathname.endsWith('.apk')) return null
    return { url: full.pathname, version }
  } catch {
    return null
  }
}

let cached: Promise<AndroidDownload | null> | undefined

function loadDownload(): Promise<AndroidDownload | null> {
  cached ??= fetch('/android/latest.json', { cache: 'no-cache' })
    .then(async (res) => {
      // 开发时 Vite 对不存在的地址回首页（text/html），当作没有安装包
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null
      return parseManifest(await res.json())
    })
    .catch(() => null)
  return cached
}

export function resetAndroidDownloadForTests() {
  cached = undefined
}

/** 电脑上（不是手机、平板）：网页版和桌面版里也给安卓安装包，下载后传到手机，或者把链接发到手机上打开 */
export function isComputer(ua: string) {
  return !/Android|iPhone|iPad|iPod|Mobile/.test(ua)
}

/**
 * 服务器上确实有安装包时返回下载地址。where 是在哪里给：phone 只在安卓手机的浏览器里（不是已经在 App 里），
 * anywhere 再加上电脑（iPhone、iPad 上装不了，不给）
 */
export function useAndroidDownload(where: 'phone' | 'anywhere' = 'phone'): AndroidDownload | null {
  const [download, setDownload] = useState<AndroidDownload | null>(null)
  useEffect(() => {
    const ua = navigator.userAgent
    if (native || /ChatApp\//.test(ua)) return
    if (!/Android/.test(ua) && !(where === 'anywhere' && isComputer(ua))) return
    let alive = true
    void loadDownload().then((d) => {
      if (alive) setDownload(d)
    })
    return () => {
      alive = false
    }
  }, [where])
  return download
}
