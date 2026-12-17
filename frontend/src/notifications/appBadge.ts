// 主屏幕图标上的未读数（网页版）：iPhone 上从主屏幕打开的、装成应用的 Chrome / Edge 才有 setAppBadge。
// 页面开着时按侧栏的未读数改；页面关着时由推送里的 badge 改（push-sw.js）。桌面版、安卓 App 有自己的角标
import { useEffect } from 'react'
import { isDesktopApp } from '../desktop/bridge'
import { isNativeApp } from '../native/bridge'

interface BadgeNavigator {
  setAppBadge?: (count?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

/** 设角标。没有这个功能、或者还没允许通知（iPhone 要先允许通知才显示角标）时什么都不做 */
export function showAppBadge(count: number) {
  const nav = navigator as Navigator & BadgeNavigator
  if (!nav.setAppBadge || !nav.clearAppBadge) return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  void (count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge()).catch(() => undefined)
}

export function useAppBadge(count: number) {
  useEffect(() => {
    if (isDesktopApp || isNativeApp) return
    showAppBadge(count)
  }, [count])
}
