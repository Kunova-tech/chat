// 安卓 App 的系统返回键（外壳把它交给网页，见 mobile/.../MainActivity.onBack）。每按一下只做一件事，按顺序：
// 0. 全屏看视频：退出全屏；来电正在响：只把 App 放到后台（不挂断、不跳页面）
// 1. 关掉最后打开的浮层（表情贴纸面板、菜单、下拉列表、正在编辑的消息、整屏通话缩小……见 backStack.ts）
// 2. 关掉最上面的弹窗（<dialog>：对话框、底部面板、看大图）
// 3. 页面往上走一级（点页面自己的返回，没有就按地址算，见 backNavigation.ts），到了「聊天」首页把 App 放到后台
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate, type NavigateFunction } from 'react-router'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useCallStore } from '../calls/callStore'
import { closeTopmost } from './backStack'
import { decideBack } from './backNavigation'
import { native } from './bridge'

/** 最上面的弹窗：焦点在哪个里面就是哪个（弹窗套弹窗时取最里面的），不然取页面上最后一个开着的 */
export function topDialog(): HTMLDialogElement | null {
  const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]
  if (open.length === 0) return null
  const focused = document.activeElement
  const holding = focused ? open.filter((d) => d.contains(focused)) : []
  return holding.at(-1) ?? open[open.length - 1]
}

/** 像按了 Esc 一样关弹窗：先发 cancel（看大图这种自己接 cancel 的照常处理），没被拦下就 close */
export function cancelDialog(dialog: HTMLDialogElement) {
  if (!dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) return
  if (!dialog.open && !dialog.hasAttribute('open')) return
  if (typeof dialog.close === 'function') {
    dialog.close()
  } else {
    // jsdom 没有 close()
    dialog.removeAttribute('open')
    dialog.dispatchEvent(new Event('close'))
  }
}

/** 页面上看得见的返回（data-app-back）。手机上会话头部的返回在电脑排版里是藏起来的（display: none），不算 */
function visiblePageBack(): HTMLElement | null {
  // 没有排版引擎（测试里）时量不出大小，只看 hidden
  const layout = document.body.getClientRects().length > 0
  const shown = [...document.querySelectorAll<HTMLElement>('[data-app-back]')].filter(
    (el) => !el.closest('[hidden], [inert]') && (!layout || el.getClientRects().length > 0),
  )
  return shown.at(-1) ?? null
}

export interface BackContext {
  navigate: NavigateFunction
  pathname: string
  key: string
  mobile: boolean
  minimize: () => void
}

/** 按了一下返回键 */
export function handleBack({ navigate, pathname, key, mobile, minimize }: BackContext) {
  if (document.fullscreenElement) {
    void document.exitFullscreen?.().catch(() => undefined)
    return
  }
  if (useCallStore.getState().incoming) return minimize()
  const dialog = topDialog()
  if (closeTopmost(dialog)) return
  if (dialog) return cancelDialog(dialog)
  const pageBack = visiblePageBack()
  const step = decideBack({ pathname, key, mobile, hasPageBack: pageBack !== null })
  if (step.kind === 'click') pageBack?.click()
  else if (step.kind === 'navigate') void navigate(step.to, { replace: step.replace })
  else if (step.kind === 'history') void navigate(-1)
  else minimize()
}

/** 在 RootLayout 里挂一次。只在会处理返回键的外壳里听（旧外壳没有 minimize，也不发 backButton） */
export function useAndroidBack() {
  const navigate = useNavigate()
  const { pathname, key } = useLocation()
  const mobile = useMobileShell()
  const press = useRef(() => {})
  useEffect(() => {
    press.current = () =>
      handleBack({ navigate, pathname, key, mobile, minimize: () => void native?.minimize?.().catch(() => undefined) })
  })
  useEffect(() => {
    if (!native?.minimize) return
    const handle = native.addListener('backButton', () => press.current())
    return () =>
      void Promise.resolve(handle)
        .then((h) => h.remove())
        .catch(() => undefined)
  }, [])
}
