// 用到时才下载的界面（比如图片编辑器）。新版本上线后，开着的旧页面要的还是旧版本的文件名，服务器上已经没有了，
// 下载会失败；以前这样整个页面就崩成「Unexpected Application Error」。现在改成弹一个提示：有新版本了，刷新后再用。
// 不自动刷新：截图、还在发的消息刷新就没了，由人自己点。
import { lazy, type ComponentType } from 'react'
import { NeedsRefresh } from './NeedsRefresh'
import { useAppUpdate } from './appUpdate'

/** 像 React 的 lazy，但下载失败时不抛错，换成「刷新后再用」的提示；关掉提示后，下次打开会再试一次下载 */
export function lazyPanel<P extends { onClose: () => void }>(load: () => Promise<ComponentType<P>>) {
  const makeLazy = () =>
    lazy(async () => {
      try {
        return { default: await load() }
      } catch {
        useAppUpdate.setState({ ready: true })
        // 也可能只是网断了一下：关掉提示后换一个新的，下次打开重新下载
        const retry = () => {
          Loaded = makeLazy()
        }
        const Fallback = (props: P) => <NeedsRefresh onClose={props.onClose} retry={retry} />
        return { default: Fallback }
      }
    })
  let Loaded = makeLazy()
  return function LazyPanel(props: P) {
    return <Loaded {...props} />
  }
}
