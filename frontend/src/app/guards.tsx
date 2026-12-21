import type { ReactNode } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { safeNext } from '../lib/format'
import { BootLogo, FullPageError } from './FullPageLoading'

/**
 * 问「你是谁」失败过、还没成功过：显示「连不上服务器」。重试的时候也留在这一页（按钮转圈），不跳回空白的转圈页。
 * 有数据（这次打开问到过，或者本机缓存里存着，chat/localCache.ts）就照常进去：断网时也能看存着的聊天
 */
const serverDown = (me: ReturnType<typeof useMe>) => !me.data && (me.isError || (me.isPending && me.errorUpdateCount > 0))

/**
 * 需要登录的页面：没登录去登录页（带上回来的地址）；还在用临时密码的先去改密码页（服务器在这之前也不让做别的事），
 * 再看有没有同意新隐私说明
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const location = useLocation()
  // 服务器出错不等于没登录：别把已登录的人送去登录页
  if (serverDown(me)) return <FullPageError onRetry={() => void me.refetch()} retrying={me.isFetching} />
  if (me.isPending) return <BootLogo />
  if (!me.data) {
    const next = location.pathname + location.search
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  if (me.data.mustChangePassword) {
    if (location.pathname === '/change-password') return children
    const dest = location.pathname + location.search
    const to = dest === '/' ? '/change-password' : `/change-password?next=${encodeURIComponent(dest)}`
    return <Navigate to={to} replace />
  }
  if (!me.data.policyAccepted && location.pathname !== '/consent') return <Navigate to="/consent" replace />
  return children
}

/** 管理后台：不是管理员就和未知地址一样处理（服务器对这些人也是 404） */
export function RequireSuperadmin({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <BootLogo />
  if (me.data?.role !== 'superadmin') return <HomeRedirect />
  return children
}

/** 管理后台：公司管理员或超级管理员（只是超级管理员的人只看到「所有公司」）；别的人和未知地址一样处理 */
export function RequireAdminConsole({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <BootLogo />
  if (me.data?.role !== 'superadmin' && !me.data?.platformAdmin) return <HomeRedirect />
  return children
}

/** 「公司」页：不是超级管理员就和未知地址一样处理（服务器对这些人也是 404） */
export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <BootLogo />
  if (!me.data?.platformAdmin) return <HomeRedirect />
  return children
}

/** 登录页：已登录就直接进应用 */
export function GuestOnly({ children }: { children: ReactNode }) {
  const me = useMe()
  const [params] = useSearchParams()
  if (serverDown(me)) return <FullPageError onRetry={() => void me.refetch()} retrying={me.isFetching} />
  if (me.isPending) return <BootLogo />
  // 刚登录成功时也走这里：回到登录前要去的地方
  if (me.data) return <Navigate to={safeNext(params.get('next'))} replace />
  return children
}

/** 首页：去「聊天」。没被加进任何团队也一样能用 */
export function HomeRedirect() {
  return <Navigate to="/chat" replace />
}
