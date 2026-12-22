import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useAdminTeams, type AdminTeam } from '../api/teams'
import { Avatar } from '../ui/Avatar'
import { ErrorNotice } from '../ui/ErrorNotice'
import { SearchIcon } from '../ui/icons'
import { TeamDashboard } from './TeamDashboard'
import { TeamDialog } from './TeamDialog'

/**
 * 管理后台的「所有团队」页。手机上只是一张清单（名字、成员数、负责人），每行一个「管理」，进 /t/:id/manage。
 * 电脑上（split）是看板（TeamDashboard，2026-12 设计稿）：上面一排团队小胶囊，下面是选中团队的数字、频道、文件、成员、空间、动态；
 * 改名、删除、管成员在看板的「设置」里（原来的 TeamManageBody）。新建的团队建好就选中它。
 * 管理员不用是团队成员也能管，但看不到频道和消息（ADR-0019），看板上只有数字。
 * 地址里的 ?team=<id>（电脑上团队「⋯ → 管理团队」跳过来）先选上那个团队
 */
export function TeamsTab({
  creating,
  onCreating,
  split = false,
}: {
  creating: boolean
  onCreating: (open: boolean) => void
  split?: boolean
}) {
  const { t } = useTranslation()
  const teams = useAdminTeams()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [params] = useSearchParams()
  const [pickedId, setPickedId] = useState<string | null>(() => params.get('team'))
  // 已经在这一页时又点了某个团队的链接（或者后退、前进）：换成那个团队
  const { key } = useLocation()
  const [seenKey, setSeenKey] = useState(key)
  if (key !== seenKey) {
    setSeenKey(key)
    const asked = params.get('team')
    if (asked) setPickedId(asked)
  }
  // 删团队时列表先刷新、团队先消失：这一小段时间右边还显示删之前的样子
  const [removing, setRemoving] = useState<AdminTeam | null>(null)
  const q = query.trim().toLowerCase()
  const shown = (teams.data ?? []).filter((team) => !q || team.name.toLowerCase().includes(q))
  const leadersOf = (team: AdminTeam) =>
    team.leaders.length ? team.leaders.map((l) => l.displayName).join(t('chat.nameSeparator')) : t('admin.teams.noLeader')

  if (split) {
    return (
      <>
        <ErrorNotice error={teams.error} />
        {teams.isPending ? (
          <p className="empty">{t('common.loading')}</p>
        ) : (
          <TeamDashboard
            teams={(teams.data ?? []).concat(removing && !teams.data?.some((x) => x.id === removing.id) ? [removing] : [])}
            pickedId={removing?.id ?? pickedId}
            onPick={setPickedId}
            onCreate={() => onCreating(true)}
            onRemoving={setRemoving}
            onDeleted={() => {
              setRemoving(null)
              setPickedId(null)
            }}
          />
        )}
        {creating && (
          <TeamDialog team={null} onClose={() => onCreating(false)} onCreated={(created) => setPickedId(created.id)} />
        )}
      </>
    )
  }

  return (
    <div>
      {/* 和「员工」分页同一行搜索框（「新建团队」在页面右上角），表格的位置两边一样 */}
      <div className="admin-toolbar employee-toolbar">
        <span className="employee-search-box">
          <SearchIcon width={16} height={16} aria-hidden="true" />
          <input
            type="search"
            className="input employee-search"
            value={query}
            placeholder={t('admin.teams.search')}
            aria-label={t('admin.teams.search')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </span>
      </div>
      <ErrorNotice error={teams.error} />
      {teams.isPending && <p className="empty">{t('common.loading')}</p>}
      {teams.data?.length === 0 && <p className="empty">{t('admin.teams.empty')}</p>}
      {teams.data && teams.data.length > 0 && shown.length === 0 && <p className="empty">{t('admin.teams.noMatch')}</p>}

      {shown.length > 0 && (
        <div className="admin-table-scroll">
          <table className="rows admin-table teams-table employees-table">
            <thead>
              <tr>
                <th scope="col">{t('admin.teams.name')}</th>
                <th scope="col">{t('admin.teams.members')}</th>
                <th scope="col">{t('admin.teams.leaders')}</th>
                <th scope="col">
                  <span className="visually-hidden">{t('common.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((team) => {
                const nameId = `team-${team.id}`
                return (
                  <tr key={team.id}>
                    <td data-label={t('admin.teams.name')}>
                      <div className="admin-person">
                        <Avatar name={team.name} seed={team.id} size={30} src={team.iconUrl ?? undefined} />
                        <span className="admin-name name-wrap" id={nameId}>
                          {team.name}
                        </span>
                      </div>
                    </td>
                    <td data-label={t('admin.teams.members')}>{team.memberCount}</td>
                    <td data-label={t('admin.teams.leaders')} className={team.leaders.length ? undefined : 'muted'}>
                      {leadersOf(team)}
                    </td>
                    <td className="admin-actions">
                      {/* 链接上只有「管理」两个字，靠 aria-describedby 告诉读屏软件是哪个团队 */}
                      <Link to={`/t/${team.id}/manage`} className="btn btn-quiet btn-small" aria-describedby={nameId}>
                        {t('admin.teams.manage')}
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <TeamDialog team={null} onClose={() => onCreating(false)} onCreated={(created) => navigate(`/t/${created.id}/manage`)} />
      )}
    </div>
  )
}
