import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useAdminTeams, type AdminTeam } from '../api/teams'
import { TeamManageBody } from '../teams/ManageTeamPage'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { PlusIcon, SearchIcon } from '../ui/icons'
import { TeamDialog } from './TeamDialog'

/**
 * 管理后台的「所有团队」页：只是一张清单（名字、成员数、负责人），每行一个「管理」，进 /t/:id/manage。
 * 改名、删除、管成员都在那个页面里。管理员不用是团队成员也能管，但看不到频道和消息。
 * split（电脑，和员工、部门一样的名单加详情）：左边团队名单（搜索、＋新建团队、人数和负责人），
 * 右边直接是选中团队的管理内容（TeamManageBody）；新建的团队建好就选中它。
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
  // 删团队时列表先刷新、团队先消失：这一小段时间右边还显示删之前的样子
  const [removing, setRemoving] = useState<AdminTeam | null>(null)
  const q = query.trim().toLowerCase()
  const shown = (teams.data ?? []).filter((team) => !q || team.name.toLowerCase().includes(q))
  const leadersOf = (team: AdminTeam) =>
    team.leaders.length ? team.leaders.map((l) => l.displayName).join(t('chat.nameSeparator')) : t('admin.teams.noLeader')

  if (split) {
    const picked = shown.find((x) => x.id === pickedId) ?? (removing?.id === pickedId ? removing : null) ?? shown[0] ?? null
    return (
      <div className="employee-split">
        <section className="employee-list-pane" aria-label={t('admin.teams.listLabel')}>
          <div className="employee-list-tools">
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
            <Button
              className="employee-add"
              aria-label={t('admin.teams.create')}
              title={t('admin.teams.create')}
              onClick={() => onCreating(true)}
            >
              <PlusIcon width={17} height={17} />
            </Button>
          </div>
          <ErrorNotice error={teams.error} />
          {teams.isPending && <p className="empty">{t('common.loading')}</p>}
          {teams.data?.length === 0 && <p className="empty">{t('admin.teams.empty')}</p>}
          {teams.data && teams.data.length > 0 && shown.length === 0 && <p className="empty">{t('admin.teams.noMatch')}</p>}
          <ul className="employee-list">
            {shown.map((team) => (
              <li key={team.id}>
                <button
                  type="button"
                  className="employee-item"
                  aria-current={picked?.id === team.id ? 'true' : undefined}
                  onClick={() => setPickedId(team.id)}
                >
                  <Avatar name={team.name} seed={team.id} size={36} src={team.iconUrl ?? undefined} />
                  <span className="employee-item-text">
                    <span className="employee-item-name">
                      <span className="admin-name-text name-clip">{team.name}</span>
                    </span>
                    <span className="employee-item-sub name-clip">
                      {t('teams.memberCount', { count: team.memberCount })} · {leadersOf(team)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="employee-detail-pane">
          {picked && (
            <div className="team-detail" role="region" aria-label={picked.name}>
              <TeamManageBody
                key={picked.id}
                team={picked}
                inline
                onRemoving={() => setRemoving(picked)}
                onDeleted={() => {
                  setRemoving(null)
                  setPickedId(null)
                }}
              />
            </div>
          )}
        </div>
        {creating && (
          <TeamDialog
            team={null}
            onClose={() => onCreating(false)}
            onCreated={(created) => {
              setQuery('')
              setPickedId(created.id)
            }}
          />
        )}
      </div>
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
