import { MOBILE, useMediaQuery } from '../../chat/useMediaQuery'
import { hasDesktopTitleBar } from '../../desktop/DesktopTitleBar'

/**
 * 要不要用手机外框（顶部栏 + 底部标签栏）：是手机（屏幕窄 ≤ 760px，或手机横过来，见 MOBILE）而且不是桌面版。
 * 桌面版窗口最窄 720px，拉窄了也保持竖栏，不出现底部标签栏
 */
export function useMobileShell(): boolean {
  const narrow = useMediaQuery(MOBILE)
  return narrow && !hasDesktopTitleBar
}
