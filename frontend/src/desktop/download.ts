import { useEffect, useState } from 'react'
import { isDesktopApp } from './bridge'

// 网页版上的「下载 Windows 版」：安装包放在服务器的 /desktop/ 下（docs/runbook.md），
// 读自动更新用的 latest.yml 就知道最新安装包叫什么，不用每次发版改前端。
// Mac 的浏览器里是「下载 Mac 版」（ADR-0033）：dmg 和清单 latest-mac.json 在 /desktop/mac/ 下。

export interface DesktopDownload {
  /** 哪种电脑的安装包：按钮上的标志、文字和说明跟着换 */
  platform: 'windows' | 'mac'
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
  return { platform: 'windows', url: `/desktop/${file}`, version, ...(size > 0 ? { size } : {}) }
}

/** 从 Mac 版的 latest-mac.json（desktop/scripts/mac-manifest.cjs 写的）里取版本号、dmg 文件名和大小。格式不对返回 null */
export function parseMacManifest(value: unknown): DesktopDownload | null {
  if (typeof value !== 'object' || value === null) return null
  const { version, path, size } = value as { version?: unknown; path?: unknown; size?: unknown }
  if (typeof version !== 'string' || !/^[0-9A-Za-z.+-]{1,40}$/.test(version)) return null
  if (typeof path !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}\.dmg$/.test(path)) return null
  const bytes = typeof size === 'number' && Number.isInteger(size) && size > 0 ? size : 0
  return { platform: 'mac', url: `/desktop/mac/${path}`, version, ...(bytes > 0 ? { size: bytes } : {}) }
}

/** 安装包大小写成「116 MB」，按 1024 算，和 Windows 资源管理器显示的一样 */
export function formatInstallerSize(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`
}

const cached = new Map<DesktopDownload['platform'], Promise<DesktopDownload | null>>()

/** 现在去服务器问最新的安装包（不用记住的结果）；没有、连不上是 null */
export function fetchDownload(platform: DesktopDownload['platform']): Promise<DesktopDownload | null> {
  const [url, parse] =
    platform === 'mac'
      ? ['/desktop/mac/latest-mac.json', async (res: Response) => parseMacManifest(await res.json())]
      : ['/desktop/latest.yml', async (res: Response) => parseLatestYml(await res.text())]
  return fetch(url, { cache: 'no-cache' })
    .then(async (res) => {
      // 开发时 Vite 对不存在的地址回首页（text/html），当作没有安装包
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null
      return parse(res)
    })
    .catch(() => null)
}

function loadDownload(platform: DesktopDownload['platform']): Promise<DesktopDownload | null> {
  let pending = cached.get(platform)
  if (!pending) {
    pending = fetchDownload(platform)
    cached.set(platform, pending)
  }
  return pending
}

/**
 * 这台电脑能装哪种桌面版：Windows 或 Mac。手机、平板是 null：
 * iPad 的 Safari 默认自称 Macintosh，靠触摸点数分出来（Mac 没有触摸屏）
 */
export function desktopPlatform(userAgent: string, maxTouchPoints: number): DesktopDownload['platform'] | null {
  if (/Windows/.test(userAgent) && !/Windows Phone/.test(userAgent)) return 'windows'
  if (/Macintosh/.test(userAgent) && maxTouchPoints <= 1) return 'mac'
  return null
}

/** 只在 Windows、Mac 电脑的浏览器里、服务器上确实有安装包时返回下载地址；桌面版里、手机上都是 null */
export function useDesktopDownload(): DesktopDownload | null {
  const [download, setDownload] = useState<DesktopDownload | null>(null)
  useEffect(() => {
    const platform = desktopPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0)
    if (isDesktopApp || !platform) return
    let alive = true
    void loadDownload(platform).then((d) => {
      if (alive) setDownload(d)
    })
    return () => {
      alive = false
    }
  }, [])
  return download
}
