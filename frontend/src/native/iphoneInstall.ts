import { useEffect, useState } from 'react'
import { native } from './bridge'

// 网页版上的「安装 iPhone App」：App 在 TestFlight 上（ADR-0031），服务器的 /ios/latest.json 写着公开邀请链接和版本，
// 没有这个文件就不显示（还没发第一版时）。格式：{ "version": "0.12.0", "testflightUrl": "https://testflight.apple.com/join/…" }

export interface IphoneInstall {
  url: string
  version: string
}

/** 只认苹果 TestFlight 的邀请链接；清单格式不对返回 null */
export function parseIphoneManifest(data: unknown): IphoneInstall | null {
  if (typeof data !== 'object' || data === null) return null
  const { testflightUrl, version } = data as { testflightUrl?: unknown; version?: unknown }
  if (typeof testflightUrl !== 'string' || typeof version !== 'string' || !/^[0-9A-Za-z.+-]{1,40}$/.test(version)) return null
  try {
    const url = new URL(testflightUrl)
    if (url.protocol !== 'https:' || url.host !== 'testflight.apple.com' || !url.pathname.startsWith('/join/')) return null
    return { url: url.href, version }
  } catch {
    return null
  }
}

let cached: Promise<IphoneInstall | null> | undefined

function load(): Promise<IphoneInstall | null> {
  cached ??= fetch('/ios/latest.json', { cache: 'no-cache' })
    .then(async (res) => {
      // 开发时 Vite 对不存在的地址回首页（text/html），当作没有
      if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null
      return parseIphoneManifest(await res.json())
    })
    .catch(() => null)
  return cached
}

export function resetIphoneInstallForTests() {
  cached = undefined
}

/** iPhone、iPad 的浏览器里（不是已经在 App 里）：TestFlight 上确实有 App 时返回链接 */
export function useIphoneInstall(): IphoneInstall | null {
  const [install, setInstall] = useState<IphoneInstall | null>(null)
  useEffect(() => {
    const ua = navigator.userAgent
    if (native || /ChatApp\//.test(ua) || !/iPhone|iPad|iPod/.test(ua)) return
    let alive = true
    void load().then((i) => {
      if (alive) setInstall(i)
    })
    return () => {
      alive = false
    }
  }, [])
  return install
}
