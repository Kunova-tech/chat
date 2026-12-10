import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Outlet } from 'react-router'
import { meKey } from '../api/account'
import { setUnauthenticatedHandler } from '../api/client'
import type { Me } from '../api/types'
import { DesktopTitleBar, hasDesktopTitleBar } from '../desktop/DesktopTitleBar'
import { useAndroidBack } from '../native/useAndroidBack'

/** 所有页面外面这一层：桌面版顶部加标题栏，网页版什么都不加 */
export function RootLayout() {
  const client = useQueryClient()
  // 安卓 App 的返回键：关菜单、关弹窗、回上一级（登录页这些不用登录的页面也要）
  useAndroidBack()

  // 开着的标签页被踢下线（停用、重设密码）：服务器回 401，就当没登录，RequireAuth 会送去登录页并记住当前地址。
  // 本来就没登录的（登录页、申请页）不用动
  useEffect(() => {
    setUnauthenticatedHandler(() => {
      client.setQueryData<Me | null | undefined>(meKey, (me) => (me ? null : me))
    })
    return () => setUnauthenticatedHandler(null)
  }, [client])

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
