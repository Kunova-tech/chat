// 用到时才下载的整页（管理后台、「公司」页）。和 lazyPanel 一样：新版本上线后旧页面要的文件下载不到，
// 或者正好赶上服务器换版本，以前整个窗口崩成「Unexpected Application Error」，桌面版连刷新的快捷键都没有，只能退出重开。
// 现在下载不到时在页面里写「有新版本了」，给一个「刷新」按钮；不自动刷新（打了一半的字、还没发的消息由人自己决定）。
import { lazy, useEffect, useReducer, type ComponentType } from 'react'
import { useAppUpdate } from './appUpdate'
import { PageNeedsRefresh } from './NeedsRefresh'

/** 像 React 的 lazy，但下载失败时不抛错，换成页面里的「有新版本了 · 刷新」；点「再试一次」重新下载 */
export function lazyPage(load: () => Promise<ComponentType>) {
  const redraw = new Set<() => void>()
  const retry = () => {
    Loaded = makeLazy()
    redraw.forEach((f) => f())
  }
  const makeLazy = () =>
    lazy(async () => {
      try {
        return { default: await load() }
      } catch {
        useAppUpdate.setState({ ready: true })
        return { default: () => <PageNeedsRefresh retry={retry} /> }
      }
    })
  let Loaded = makeLazy()
  return function LazyPage() {
    const [, bump] = useReducer((n: number) => n + 1, 0)
    useEffect(() => {
      redraw.add(bump)
      return () => {
        redraw.delete(bump)
      }
    }, [])
    return <Loaded />
  }
}
