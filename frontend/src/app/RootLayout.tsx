import { Outlet } from 'react-router'
import { DesktopTitleBar, hasDesktopTitleBar } from '../desktop/DesktopTitleBar'

/** 所有页面外面这一层：桌面版顶部加标题栏，网页版什么都不加 */
export function RootLayout() {
  if (!hasDesktopTitleBar) return <Outlet />
  return (
    <>
      <DesktopTitleBar />
      <div className="root-body">
        <Outlet />
      </div>
    </>
  )
}
