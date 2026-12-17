// iPhone、iPad 上顶部那一行提示（IosPushBanner）该不该出、出哪种
import { isDesktopApp } from '../desktop/bridge'
import { isIOS, isStandalone } from '../lib/ios'
import { isNativeApp } from '../native/bridge'

/** 点了关掉以后，隔多久再提示一次 */
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000
const SNOOZE_KEY = 'chat:iosPushHint'

export type IosPushHint = 'install' | 'enable' | 'denied'

function snoozed(now: number) {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > now
  } catch {
    return false
  }
}

export function snoozeIosPushHint(now = Date.now()) {
  try {
    localStorage.setItem(SNOOZE_KEY, String(now + SNOOZE_MS))
  } catch {
    // 无痕模式存不了：这次关掉就行
  }
}

/**
 * 这台 iPhone 现在该提示什么：
 * 在 Safari 里（没放到主屏幕）教他「添加到主屏幕」，iPhone 只有从主屏幕图标打开的网页才能收推送；
 * 从主屏幕打开、还没问过要不要通知的，给一个「打开」按钮（iPhone 只认用户点了按钮才弹允许框）。
 * 允许过、拒绝过的不提示（拒绝了的在「设置 → 通知」里有说明）
 */
export function iosPushHint(now = Date.now()): IosPushHint | null {
  if (isDesktopApp || isNativeApp || !isIOS() || !window.isSecureContext || snoozed(now)) return null
  if (!isStandalone()) return 'install'
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) return null
  return Notification.permission === 'default' ? 'enable' : null
}
