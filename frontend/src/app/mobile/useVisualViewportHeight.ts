import { useEffect } from 'react'

/**
 * 手机外框和登录类页面（AuthLayout）让页面铺到刘海和底部横条下面（viewport-fit=cover），它们自己用 env(safe-area-inset-*) 让开；
 * 安卓键盘弹出时缩小页面（interactive-widget）。电脑布局没有处理安全区，横屏手机上不能铺进去，所以离开这些页面时换回原样
 */
export function useViewportFitCover() {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    if (!meta) return
    const original = meta.content
    meta.content = `${original}, viewport-fit=cover, interactive-widget=resizes-content`
    return () => {
      meta.content = original
    }
  }, [])
}

/**
 * 手机键盘弹出时，可见区域变矮。把可见高度写进 CSS 变量 --vvh，手机外框按它定高度，输入框就跟着键盘上来，不被挡住。
 * （iPhone 的 Safari 不会因为键盘缩小页面，只能这样；安卓 Chrome 靠 viewport 里的 interactive-widget）
 */
export function useVisualViewportHeight() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    // --vvt：iPhone 弹键盘时会把整页往上推一段，外框跟着这段距离放，顶部栏才不会被推出屏幕
    // iPhone 滑动时 visualViewport 的 scroll 事件一帧好几次，每次改根元素的变量都要整页重算样式、重排，滑起来卡。
    // 所以一帧最多算一次，数没变就不写
    let frame = 0
    let last = ''
    let open = false
    const apply = () => {
      frame = 0
      const h = Math.round(viewport.height)
      // 只有键盘开着（可见区域明显比页面矮）才跟着偏移挪外框。平时整页回弹也会让 offsetTop 变，
      // 外框一帧一帧追着它挪，整个页面看起来就在晃。
      // 页面高度要用 documentElement.clientHeight（布局高度，键盘弹出也不变）：iPhone 上 window.innerHeight 会跟着键盘变矮，
      // 用它就永远认不出键盘，外框留在原地，页面被推上去以后整屏空白
      const keyboard = root.clientHeight - viewport.height > 120
      const top = keyboard ? Math.max(0, Math.round(viewport.offsetTop)) : 0
      if (keyboard !== open) {
        open = keyboard
        // 键盘开着时底部横条在键盘下面，输入框、标签栏不用再给它让位（不然输入框和键盘之间空一条），见 mobile.css
        root.toggleAttribute('data-keyboard', keyboard)
        // iPhone 收起键盘后，有时整页还停在被推上去的位置（外框上面露出一截空白）：页面本身不该滚，放回顶上
        if (!keyboard && (window.scrollX || window.scrollY)) window.scrollTo(0, 0)
      }
      const key = `${h},${top}`
      if (key === last) return
      last = key
      root.style.setProperty('--vvh', `${h}px`)
      root.style.setProperty('--vvt', `${top}px`)
    }
    const update = () => {
      if (!frame) frame = requestAnimationFrame(apply)
    }
    // 安卓 App 里键盘收起（比如点表情、键盘换成面板）时，visualViewport 有时不发最后一次 resize：
    // 外框停在键盘开着时的高度，面板下面空一大块。所以收起键盘、窗口变了以后，过一会儿再量几次（数没变就什么都不写）
    let later: number[] = []
    const settle = () => {
      update()
      later.forEach((x) => window.clearTimeout(x))
      later = [120, 350, 700].map((ms) => window.setTimeout(update, ms))
    }
    apply()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    window.addEventListener('resize', settle)
    document.addEventListener('focusout', settle)
    return () => {
      cancelAnimationFrame(frame)
      later.forEach((x) => window.clearTimeout(x))
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      window.removeEventListener('resize', settle)
      document.removeEventListener('focusout', settle)
      root.style.removeProperty('--vvh')
      root.style.removeProperty('--vvt')
      root.removeAttribute('data-keyboard')
    }
  }, [])
}
