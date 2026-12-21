import { native } from './bridge'

/**
 * 轻震一下。press：长按拿起、选中消息；ready：下拉刷新拉够了。
 * 安卓 App（0.13.5 起）用系统的触感反馈：App 没有震动权限，网页的 navigator.vibrate 在里面没效果。
 * 浏览器和旧外壳用 navigator.vibrate（手机 Chrome 要先碰过页面才震；电脑、iPhone 没有，就算了）
 */
export function haptic(kind: 'press' | 'ready') {
  if (native?.haptic) {
    void native.haptic({ kind }).catch(() => {})
    return
  }
  navigator.vibrate?.(kind === 'ready' ? 10 : 15)
}
