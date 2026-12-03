import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useMe } from '../api/account'
import { useTeams } from '../api/teams'
import { FullPageLoading } from './FullPageLoading'

/** 需要登录的页面：没登录去登录页（带上回来的地址），没同意新隐私说明去同意页 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const location = useLocation()
  if (me.isPending) return <FullPageLoading />
  if (!me.data) {
    const next = location.pathname + location.search
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  if (!me.data.policyAccepted && location.pathname !== '/consent') return <Navigate to="/consent" replace />
  return children
}

/** 登录、注册页：已登录就直接进应用 */
export function GuestOnly({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <FullPageLoading />
  if (me.data) return <Navigate to="/" replace />
  return children
}

/** 首页：去第一个团队，没有团队就去欢迎页（加入或创建） */
export function HomeRedirect() {
  const teams = useTeams()
  if (teams.isPending) return <FullPageLoading />
  const first = teams.data?.[0]
  return <Navigate to={first ? `/t/${first.id}` : '/welcome'} replace />
}
