import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useAdminTeams } from '../api/teams'
import { Avatar } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TeamDialog } from './TeamDialog'

/**
 * 管理后台的「所有团队」页：只是一张清单（名字、成员数、负责人），每行一个「管理」，进 /t/:id/manage。
 * 改名、删除、管成员都在那个页面里。管理员不用是团队成员也能管，但看不到频道和消息
 */
export function TeamsTab() {
  const { t } = useTranslation()
  const teams = useAdminTeams()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)

  return (
    <div>
      <div className="admin-toolbar">
        <Button size="small" onClick={() => setCreating(true)}>
          {t('admin.teams.create')}
        </Button>
      </div>
      <ErrorNotice error={teams.error} />
      {teams.isPending && <p className="empty">{t('common.loading')}</p>}
      {teams.data?.length === 0 && <p className="empty">{t('admin.teams.empty')}</p>}

      {teams.data && teams.data.length > 0 && (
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
              {teams.data.map((team) => {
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
                      {team.leaders.length
                        ? team.leaders.map((l) => l.displayName).join(t('chat.nameSeparator'))
                        : t('admin.teams.noLeader')}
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
        <TeamDialog team={null} onClose={() => setCreating(false)} onCreated={(created) => navigate(`/t/${created.id}/manage`)} />
      )}
    </div>
  )
}
