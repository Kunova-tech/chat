import { useEffect, useState } from 'react'
import { isDesktopApp } from './bridge'
import { isInstalledApp, useInstallApp } from './install'

// 网页版上的「下载 Windows 版」：安装包放在服务器的 /desktop/ 下（docs/runbook.md），
// 读自动更新用的 latest.yml 就知道最新安装包叫什么，不用每次发版改前端。

export interface DesktopDownload {
  url: string
  version: string
  /** 安装包大小（字节），latest.yml 里没有就是 undefined */
  size?: number
}

/** 从 latest.yml 里取版本号、安装包文件名和大小。格式不对返回 null */
export function parseLatestYml(text: string): DesktopDownload | null {
  const version = /^version:\s*['"]?([0-9A-Za-z.+-]{1,40})['"]?\s*$/m.exec(text)?.[1]
  const file = /^path:\s*['"]?([A-Za-z0-9._-]{1,120}\.exe)['"]?\s*$/m.exec(text)?.[1]
  if (!version || !file) return null
  // 大小写在 files 下面那一项里（有缩进）；只有一个安装包，取第一个
  const size = Number(/^\s*size:\s*(\d{1,12})\s*$/m.exec(text)?.[1])
  return { url: `/desktop/${file}`, version, ...(size > 0 ? { size } : {}) }
}

/** 安装包大小写成「116 MB」，按 1024 算，和 Windows 资源管理器显示的一样 */
export function formatInstallerSize(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`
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

/** 只在 Windows 电脑的浏览器里、服务器上确实有安装包时返回下载地址；桌面版里、装好的网页应用里、手机上都是 null */
export function useDesktopDownload(): DesktopDownload | null {
  const [download, setDownload] = useState<DesktopDownload | null>(null)
  useEffect(() => {
    if (isDesktopApp || isInstalledApp() || !/Windows/.test(navigator.userAgent) || /Windows Phone/.test(navigator.userAgent)) return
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

/** 「通知」设置里这一块用哪段说明：能安装为应用就讲应用，否则讲桌面版 */
export function useGetAppKind(): 'install' | 'download' | null {
  const install = useInstallApp()
  const download = useDesktopDownload()
  return install ? 'install' : download ? 'download' : null
}
