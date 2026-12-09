import { useTranslation } from 'react-i18next'
import { Navigate, useSearchParams } from 'react-router'
import { useMe } from '../api/account'
import { useTeams } from '../api/teams'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { MOBILE, useMediaQuery } from '../chat/useMediaQuery'
import { UsersIcon } from '../ui/icons'
import { CreateTeamButton } from './CreateTeamButton'
import { TeamList } from './TeamList'

/**
 * 「团队」标签（/teams，照 Teams）：
 * 手机上我所在的团队都在这一页，点团队展开、收起它的频道，⋯ 里是成员、新建频道、管理团队；
 * 管理员最下面有「创建团队」。
 * 电脑上团队列表在左边栏里（TeamsSidebar），这里只是还没打开频道时的空白提示；
 * 桌面版窗口拉窄时左边栏藏起来了，这里就显示和手机一样的列表
 */
export function TeamsPage() {
  const { t } = useTranslation()
  const mobile = useMobileShell()
  const narrow = useMediaQuery(MOBILE)
  const teams = useTeams()
  const list = teams.data ?? []
  const admin = useMe().data?.role === 'superadmin'
  const [params] = useSearchParams()
  const focus = params.get('open') ?? undefined

  // 员工不在任何团队里时没有「团队」这个应用，直接打开 /teams 也回聊天
  if (!admin && teams.isSuccess && list.length === 0) return <Navigate to="/chat" replace />
  if (!mobile && !narrow) {
    return (
      <div className="empty-state">
        <UsersIcon className="empty-state-icon" width={40} height={40} aria-hidden="true" />
        <p className="empty-state-text">{t('teams.pickChannel')}</p>
      </div>
    )
  }
  if (teams.isSuccess && list.length === 0) {
    return (
      <div className="empty-state">
        <UsersIcon className="empty-state-icon" width={40} height={40} aria-hidden="true" />
        <p className="empty-state-text">{t(admin ? 'mobile.teams.noneAdmin' : 'mobile.teams.none')}</p>
        {admin && <CreateTeamButton />}
      </div>
    )
  }

  return (
    <div className="teams-page">
      <TeamList teams={list} variant="phone" focus={focus} />
      {admin && (
        <div className="teams-page-foot">
          <CreateTeamButton />
        </div>
      )}
    </div>
  )
}
