import { useEffect, useState } from 'react'
import { watchForUpdates } from '../lib/appUpdate'
import { readStored, writeStored } from '../lib/storage'
import { desktop } from './bridge'
import { type DesktopDownload, fetchDownload } from './download'

// 桌面版外壳自己的新版本（安装包）。0.7.0 起的 Windows 外壳在后台下好了会告诉网页，点一下就重启装上；
// 更早的外壳和 Mac 没有这个接口：网页自己比服务器上的清单和外壳的版本号，给下载链接。

export type ShellUpdate = { kind: 'restart'; version: string } | { kind: 'download'; version: string; download: DesktopDownload }

/** 点了「稍后」，隔这么久再提醒 */
export const LATER_MS = 24 * 60 * 60_000
const LATER_KEY = 'chat.updateLater'

/** a 比 b 新。只认 0.7.0 这种三段数字，别的都当不是 */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) return false
  const i = x.findIndex((n, at) => n !== y[at])
  return i >= 0 && x[i] > y[i]
}

/** 这个版本点过「稍后」、还没到再提醒的时候。换了更新的版本就马上提醒 */
export function isPutOff(version: string, now = Date.now()): boolean {
  const [saved, until] = (readStored(LATER_KEY) ?? '').split('|')
  return saved === version && now < Number(until)
}

async function findDownload(): Promise<ShellUpdate | null> {
  const info = await desktop?.getInfo().catch(() => null)
  if (!info?.packaged) return null
  const download = await fetchDownload(desktop?.platform === 'mac' ? 'mac' : 'windows')
  return download && isNewer(download.version, info.version) ? { kind: 'download', version: download.version, download } : null
}

/** 桌面版有新的安装包时返回它；网页版、已经最新、点过「稍后」都是 null */
export function useShellUpdate(): { update: ShellUpdate | null; later: () => void } {
  const [update, setUpdate] = useState<ShellUpdate | null>(null)
  useEffect(() => {
    if (!desktop) return
    let live = true
    const show = (found: ShellUpdate | null) => {
      if (live && found) setUpdate(isPutOff(found.version) ? null : found)
    }
    const ready = (found: { version: string } | null) => show(found && { kind: 'restart', version: found.version })
    const check = () => {
      if (desktop?.getUpdate) void desktop.getUpdate().then(ready).catch(() => undefined)
      else void findDownload().then(show)
    }
    check()
    // 定时再看：旧外壳要问服务器，新外壳是「稍后」到时间了再提醒
    const stop = watchForUpdates(check)
    const off = desktop.onUpdateReady?.(ready)
    return () => {
      live = false
      stop()
      off?.()
    }
  }, [])
  const later = () => {
    if (update) writeStored(LATER_KEY, `${update.version}|${Date.now() + LATER_MS}`)
    setUpdate(null)
  }
  return { update, later }
}
