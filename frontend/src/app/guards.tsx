import type { ReactNode } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useTeams } from '../api/teams'
import { safeNext } from '../lib/format'
import { FullPageError, FullPageLoading } from './FullPageLoading'

/** 问「你是谁」失败过、还没成功过：显示「连不上服务器」。重试的时候也留在这一页（按钮转圈），不跳回空白的转圈页 */
const serverDown = (me: ReturnType<typeof useMe>) => me.isError || (me.isPending && me.errorUpdateCount > 0)

/** 需要登录的页面：没登录去登录页（带上回来的地址），没同意新隐私说明去同意页 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const location = useLocation()
  // 服务器出错不等于没登录：别把已登录的人送去登录页
  if (serverDown(me)) return <FullPageError onRetry={() => void me.refetch()} retrying={me.isFetching} />
  if (me.isPending) return <FullPageLoading />
  if (!me.data) {
    const next = location.pathname + location.search
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  // 用临时密码登录的人先设自己的密码：服务器在这之前拒绝其他所有接口，所以这一步要排在同意隐私之前
  // 在 /set-password 上就放行，不再看同意隐私（不然两个页面会互相跳）
  if (me.data.mustChangePassword) {
    if (location.pathname === '/set-password') return children
    // 带上原来要去的地方，设好密码以后回到那里（首页不用带）
    const dest = location.pathname + location.search
    const to = dest === '/' ? '/set-password' : `/set-password?next=${encodeURIComponent(dest)}`
    return <Navigate to={to} replace />
  }
  if (!me.data.policyAccepted && location.pathname !== '/consent') return <Navigate to="/consent" replace />
  return children
}

/** 管理后台：不是超级管理员就和未知地址一样处理（服务器对这些人也是 404） */
export function RequireSuperadmin({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <FullPageLoading />
  if (me.data?.role !== 'superadmin') return <HomeRedirect />
  return children
}

/** 平台后台：不是平台管理员就和未知地址一样处理（服务器对这些人也是 404） */
export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <FullPageLoading />
  if (!me.data?.platformAdmin) return <HomeRedirect />
  return children
}

/** 登录页：已登录就直接进应用 */
export function GuestOnly({ children }: { children: ReactNode }) {
  const me = useMe()
  const [params] = useSearchParams()
  if (serverDown(me)) return <FullPageError onRetry={() => void me.refetch()} retrying={me.isFetching} />
  if (me.isPending) return <FullPageLoading />
  // 刚登录成功时也走这里：回到登录前要去的地方
  if (me.data) return <Navigate to={safeNext(params.get('next'))} replace />
  return children
}

/** 首页：去第一个团队，没有团队就去欢迎页（加入或创建） */
export function HomeRedirect() {
  const teams = useTeams()
  if (teams.isPending) return <FullPageLoading />
  const first = teams.data?.[0]
  return <Navigate to={first ? `/t/${first.id}` : '/welcome'} replace />
}
