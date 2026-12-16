import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { useMe } from '../api/account'
import { useTeams } from '../api/teams'
import { CreateTeamButton } from './CreateTeamButton'
import { TeamList } from './TeamList'

/**
 * 电脑「团队」应用的左边栏（2026-12 第二版草图 E）：不放大标题，左边一列团队头像，
 * 右边一张卡片是选中的团队（名字、人数、⋯、「找频道」和频道）。管理员在头像那一列最后有「＋」创建团队
 */
export function TeamsSidebar() {
  const { t } = useTranslation()
  const { teamId } = useParams()
  const teams = useTeams()
  const admin = useMe().data?.role === 'superadmin'
  const list = teams.data ?? []

  return (
    <aside className="sidebar sidebar-teams" aria-label={t('teams.title')}>
      {/* 不画大标题（竖栏已经标着是「团队」），卡片顶边和右边的会话区域对齐；读屏软件还是有这个标题 */}
      <h2 className="visually-hidden">{t('teams.title')}</h2>
      {teams.isSuccess && list.length === 0 ? (
        <div className="sidebar-teams-none">
          <p>{t(admin ? 'mobile.teams.noneAdmin' : 'mobile.teams.none')}</p>
          {admin && <CreateTeamButton />}
        </div>
      ) : (
        <TeamList teams={list} variant="desktop" focus={teamId} canCreate={admin} />
      )}
    </aside>
  )
}
