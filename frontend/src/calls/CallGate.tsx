import { lazy, Suspense } from 'react'
import { useAppUpdate } from '../lib/appUpdate'
import { useCallStore } from './callStore'

/**
 * 通话界面用到时才下载：它带着 LiveKit（几百 KB），放在主包里会让主包超过 PWA 预缓存的 2 MiB 上限（构建失败）。
 * 预缓存照样把这一块提前存好，打开通话时从本机读，不用等网络。
 * 新版本上线后，开着的旧页面要的旧文件名服务器上已经没有了：下载失败时不崩，弹「有新版本，刷新」的提示
 */
const CallView = lazy(() =>
  import('./CallView')
    .then((m) => ({ default: m.CallView }))
    .catch(() => {
      useAppUpdate.setState({ ready: true })
      return { default: () => null }
    }),
)

/** 挂在 AppShell 最外层：有通话时才去拿通话界面（见 CallView） */
export function CallGate() {
  const current = useCallStore((s) => s.current)
  if (!current) return null
  return (
    <Suspense fallback={null}>
      <CallView />
    </Suspense>
  )
}
