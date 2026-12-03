import { useTranslation } from 'react-i18next'
import { Link, Outlet } from 'react-router'
import { useTeams } from '../api/teams'
import { FullPageLoading } from '../app/FullPageLoading'
import { useCurrentTeam } from './useCurrentTeam'

/** /t/:teamId 下的页面：团队不存在或不是成员时给出说明 */
export function TeamGate() {
  const { t } = useTranslation()
  const teams = useTeams()
  const team = useCurrentTeam()
  if (teams.isPending) return <FullPageLoading />
  if (!team) {
    return (
      <div className="page page-narrow page-centered">
        <h1 className="page-title">{t('errors.team_not_found')}</h1>
        <Link to="/" className="btn btn-quiet">
          {t('teams.join.goHome')}
        </Link>
      </div>
    )
  }
  return <Outlet context={team} />
}
