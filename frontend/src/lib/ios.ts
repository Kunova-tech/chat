// iPhone、iPad 上的网页：权限和通知在别处改，提示要说 iPhone 上的做法

/** iPhone、iPad。iPadOS 13 起 Safari 自称 Mac，靠触点数分辨 */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

/** 从主屏幕图标打开的（不是在 Safari 里）。iPhone 只有这样才能收网页推送（iOS 16.4 起） */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
}
