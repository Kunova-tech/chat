import { useEffect } from 'react'

/**
 * 只在手机外框里让页面铺到刘海和底部横条下面（viewport-fit=cover），外框自己用 env(safe-area-inset-*) 让开；
 * 安卓键盘弹出时缩小页面（interactive-widget）。电脑布局和登录页没有处理安全区，横屏手机上不能铺进去，所以离开外框时换回原样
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
    const update = () => {
      root.style.setProperty('--vvh', `${Math.round(viewport.height)}px`)
      root.style.setProperty('--vvt', `${Math.round(viewport.offsetTop)}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      root.style.removeProperty('--vvh')
      root.style.removeProperty('--vvt')
    }
  }, [])
}
