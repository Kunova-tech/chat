import { useEffect, useState } from 'react'
import { isDesktopApp } from './bridge'

// 网页版上的「下载 Windows 桌面版」：安装包放在服务器的 /desktop/ 下（docs/runbook.md），
// 读自动更新用的 latest.yml 就知道最新安装包叫什么，不用每次发版改前端。

export interface DesktopDownload {
  url: string
  version: string
}

/** 从 latest.yml 里取版本号和安装包文件名。格式不对返回 null */
export function parseLatestYml(text: string): DesktopDownload | null {
  const version = /^version:\s*['"]?([0-9A-Za-z.+-]{1,40})['"]?\s*$/m.exec(text)?.[1]
  const file = /^path:\s*['"]?([A-Za-z0-9._-]{1,120}\.exe)['"]?\s*$/m.exec(text)?.[1]
  if (!version || !file) return null
  return { url: `/desktop/${file}`, version }
}

let cached: Promise<DesktopDownload | null> | undefined

function loadDownload(): Promise<DesktopDownload | null> {
  cached ??= fetch('/desktop/latest.yml', { cache: 'no-cache' })
    .then(async (res) => {
      // 开发时 Vite 对不存在的地址回首页（text/html），当作没有安装包
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null
      return parseLatestYml(await res.text())
    })
    .catch(() => null)
  return cached
}

/** 只在 Windows 电脑的浏览器里、服务器上确实有安装包时返回下载地址；桌面版里、手机上都是 null */
export function useDesktopDownload(): DesktopDownload | null {
  const [download, setDownload] = useState<DesktopDownload | null>(null)
  useEffect(() => {
    if (isDesktopApp || !/Windows/.test(navigator.userAgent) || /Windows Phone/.test(navigator.userAgent)) return
    let alive = true
    void loadDownload().then((d) => {
      if (alive) setDownload(d)
    })
    return () => {
      alive = false
    }
  }, [])
  return download
}
