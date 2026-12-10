// Mac 电脑上的网页：快捷键的写法、系统截图的按法和 Windows 不一样

import { isIOS } from './ios'

/** Mac 电脑（不算自称 Mac 的 iPad） */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false
  try {
    return /Macintosh|Mac OS X/.test(navigator.userAgent) && !isIOS()
  } catch {
    // 读不到 userAgent（测试里换成假的 navigator）：当不是 Mac
    return false
  }
}
