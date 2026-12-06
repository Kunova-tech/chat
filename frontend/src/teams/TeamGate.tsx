import { Navigate, Outlet } from 'react-router'
import { useTeams } from '../api/teams'
import { FullPageLoading } from '../app/FullPageLoading'
import { useCurrentTeam } from './useCurrentTeam'

/**
 * /t/:teamId 下的页面。团队不存在、我不是成员、或者正在看的时候团队被删了 / 我被移出了（team.removed）：回「聊天」。
 * 管理员管不在里面的团队去管理后台的「团队」页
 */
export function TeamGate() {
  const teams = useTeams()
  const team = useCurrentTeam()
  if (teams.isPending) return <FullPageLoading />
  if (!team) return <Navigate to="/chat" replace />
  return <Outlet context={team} />
}
