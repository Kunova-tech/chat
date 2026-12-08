import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { useMe } from '../api/account'
import { useTeams } from '../api/teams'
import { CreateTeamButton } from './CreateTeamButton'
import { TeamList } from './TeamList'

/**
 * 电脑「团队」应用的左边栏：我所在的所有团队，点开是频道（和手机「团队」页一样），
 * 最下面管理员有「创建团队」，建好进新团队的「管理团队」
 */
export function TeamsSidebar() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const teams = useTeams()
  const admin = useMe().data?.role === 'superadmin'
  const list = teams.data ?? []

  return (
    <aside className="sidebar sidebar-teams">
      <div className="sidebar-head">
        <h1 className="sidebar-team">{t('teams.title')}</h1>
      </div>
      <div className="sidebar-teams-list">
        {teams.isSuccess && list.length === 0 && (
          <p className="sidebar-teams-none">{t(admin ? 'mobile.teams.noneAdmin' : 'mobile.teams.none')}</p>
        )}
        <TeamList teams={list} variant="desktop" focus={teamId} />
      </div>
      {admin && (
        <div className="sidebar-foot">
          <CreateTeamButton />
        </div>
      )}
    </aside>
  )
}
