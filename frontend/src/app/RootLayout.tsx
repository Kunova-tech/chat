import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Outlet } from 'react-router'
import { meKey } from '../api/account'
import { setPasswordChangeHandler, setUnauthenticatedHandler } from '../api/client'
import type { Me } from '../api/types'
import { DesktopTitleBar, hasDesktopTitleBar } from '../desktop/DesktopTitleBar'

/** 所有页面外面这一层：桌面版顶部加标题栏，网页版什么都不加 */
export function RootLayout() {
  const client = useQueryClient()

  // 开着的旧标签页：服务器说「先改密码」，就把缓存里的用户标成必须改密码，RequireAuth 会把人送去 /set-password。
  // 已经标过就不再动，所以在 /set-password 上不会来回跳
  useEffect(() => {
    setPasswordChangeHandler(() => {
      client.setQueryData<Me | null | undefined>(meKey, (me) =>
        me && !me.mustChangePassword ? { ...me, mustChangePassword: true } : me,
      )
    })
    return () => setPasswordChangeHandler(null)
  }, [client])

  // 开着的标签页被踢下线（停用、重发临时密码、公司停用）：服务器回 401，就当没登录，RequireAuth 会送去登录页并记住当前地址。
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
